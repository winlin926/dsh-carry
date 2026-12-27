/**
 * Host ↔ service-node tunnel protocol.
 *
 * The Host plugin (`src/`) and the public node (`remote-server/`) both import this module, so
 * the wire format has exactly one definition. Every WSS message is binary:
 *
 *   [4-byte big-endian JSON header length][UTF-8 JSON header][payload bytes]
 *
 * The JSON header always carries `t` (frame type). A payload is at most
 * `TUNNEL_FRAME_PAYLOAD_MAX` bytes; larger bodies are split by the sender and reassembled by
 * the receiver from the frame type alone (`http.body`/`http.chunk`/`ws.frame`).
 */
import { Buffer } from 'node:buffer'

/** The single upgrade path the node accepts Host tunnels on. */
export const TUNNEL_PATH = '/v1/tunnel'
/** Version of the tunnel frame contract; both ends must agree in the first hello frame. */
export const TUNNEL_PROTOCOL_VERSION = 2

/** Upper bound for the JSON header (defensive: real headers are a few hundred bytes). */
export const TUNNEL_FRAME_HEADER_MAX = 16 * 1024
/** Upper bound for one frame payload. */
export const TUNNEL_FRAME_PAYLOAD_MAX = 48 * 1024
/** Upper bound for one whole WSS message (used as the `ws` `maxPayload`). */
export const TUNNEL_MESSAGE_MAX = 4 + TUNNEL_FRAME_HEADER_MAX + TUNNEL_FRAME_PAYLOAD_MAX
/** Upper bound for one proxied application WebSocket message across tunnel slices. */
export const TUNNEL_WS_MESSAGE_MAX = 32 * 1024 * 1024
/** Only compress tunnel WebSocket messages at or above this byte size (skip small deltas). */
export const TUNNEL_WS_COMPRESS_THRESHOLD = 1024
/** Shared RFC 7692 permessage-deflate options for the Host ↔ node tunnel and node ↔ device WS proxy. */
export const TUNNEL_DEFLATE_OPTIONS = {
  serverNoContextTakeover: true,
  clientNoContextTakeover: true,
  zlibDeflateOptions: { level: 1 },
  threshold: 1024,
} as const

/** Both ends send `{ t: 'ping' }` this often. */
export const TUNNEL_HEARTBEAT_INTERVAL_MS = 20_000
/** No frame of any kind for this long means the peer is gone. */
export const TUNNEL_HEARTBEAT_TIMEOUT_MS = 60_000
/** Total budget of one non-streaming HTTP request (headers + body). */
export const TUNNEL_REQUEST_TIMEOUT_MS = 120_000
/** Idle budget of a streaming response (SSE) or a WebSocket session. */
export const TUNNEL_IDLE_TIMEOUT_MS = 120_000
/** Pause reading the source direction above this much unsent data. */
export const TUNNEL_BACKPRESSURE_HIGH_WATER = 1024 * 1024
/** Resume reading once the socket drains below this. */
export const TUNNEL_BACKPRESSURE_LOW_WATER = 256 * 1024
/** A Host's Host tunnel refuses a new connection when this many requests are in flight. */
export const TUNNEL_MAX_REQUESTS_PER_HOST = 64
/** A paired device may run this many tunnel requests at once. */
export const TUNNEL_MAX_REQUESTS_PER_DEVICE = 16
/** How long the node waits for the first `hello` after the WSS handshake. */
export const TUNNEL_HELLO_TIMEOUT_MS = 10_000

export type TunnelCapability = 'http' | 'ws' | 'assets' | 'direct'
export interface TunnelRelayDevice {
  id: string
  name: string
}
export type TunnelHeaderValue = string | string[]
export type TunnelHeaders = Record<string, TunnelHeaderValue>

/** Host → node, first frame of a tunnel connection. */
export interface TunnelHelloFrame {
  t: 'hello'
  hostId: string
  version: string
  tunnelProtocol: number
  capabilities: TunnelCapability[]
}

/** Node → Host: begin one proxied HTTP request. */
export interface TunnelHttpRequestFrame {
  t: 'http.request'
  id: string
  method: string
  path: string
  headers: TunnelHeaders
  relayDevice?: TunnelRelayDevice
}
/** Node → Host: one piece of the request body, after the header frame. */
export interface TunnelHttpBodyFrame {
  t: 'http.body'
  id: string
}
/** Node → Host: the request body is complete. */
export interface TunnelHttpBodyEndFrame {
  t: 'http.body.end'
  id: string
}
/** Host → node: response header. */
export interface TunnelHttpResponseFrame {
  t: 'http.response'
  id: string
  status: number
  headers: TunnelHeaders
}
/** Host → node: one piece of the response body. */
export interface TunnelHttpChunkFrame {
  t: 'http.chunk'
  id: string
}
/** Host → node: the response is complete. */
export interface TunnelHttpEndFrame {
  t: 'http.end'
  id: string
}
/** Host → node: the response failed before it could be completed. */
export interface TunnelHttpErrorFrame {
  t: 'http.error'
  id: string
  code: string
  message: string
}
/** Either side: abandon request `id`. */
export interface TunnelHttpCancelFrame {
  t: 'http.cancel'
  id: string
}
/** Node → Host: the device link is congested; stop reading the upstream response. */
export interface TunnelHttpResponsePauseFrame {
  t: 'http.response.pause'
  id: string
}
/** Node → Host: the device link drained; resume the upstream response. */
export interface TunnelHttpResponseResumeFrame {
  t: 'http.response.resume'
  id: string
}
/** Host → Node: the upstream request buffer is full; stop sending request body frames. */
export interface TunnelHttpRequestPauseFrame {
  t: 'http.request.pause'
  id: string
}
/** Host → Node: the upstream request drained; resume request body frames. */
export interface TunnelHttpRequestResumeFrame {
  t: 'http.request.resume'
  id: string
}

/** Node → Host: upgrade one incoming WebSocket request. */
export interface TunnelWsOpenFrame {
  t: 'ws.open'
  id: string
  path: string
  headers: TunnelHeaders
  relayDevice?: TunnelRelayDevice
  protocols?: string[]
}
/** Host → node: the upstream WebSocket opened (or failed). */
export interface TunnelWsAckFrame {
  t: 'ws.ack'
  id: string
  ok: boolean
  status?: number
  headers?: TunnelHeaders
  /** Only the protocol the upstream socket actually negotiated; absent when none was negotiated. */
  protocol?: string
  message?: string
}
/** Either side: one WebSocket message (or one slice when `fin === false`). `binary` distinguishes text from binary frames. */
export interface TunnelWsFrameFrame {
  t: 'ws.frame'
  id: string
  binary: boolean
  fin?: boolean
}
/** Either side: close one WebSocket. */
export interface TunnelWsCloseFrame {
  t: 'ws.close'
  id: string
  code?: number
  reason?: string
}
/** Either side: the peer's WebSocket send queue is congested; stop sending ws.frame data. */
export interface TunnelWsPauseFrame {
  t: 'ws.pause'
  id: string
}
/** Either side: the peer's WebSocket send queue drained; resume ws.frame data. */
export interface TunnelWsResumeFrame {
  t: 'ws.resume'
  id: string
}

/** Either side: liveness. */
export interface TunnelPingFrame {
  t: 'ping'
  at: number
}
/** Either side: liveness answer. */
export interface TunnelPongFrame {
  t: 'pong'
  at: number
}

/** Node → Host: a device asks to pair; the Host operator must decide. */
export interface TunnelPairRequestFrame {
  t: 'pair.request'
  requestId: string
  clientDeviceId: string
  clientName: string
  clientIdentityKey: string
  verificationCode: string
  expiresAt: number
}
/** Host → node: the operator approved a pending pairing. */
export interface TunnelPairApproveFrame {
  t: 'pair.approve'
  requestId: string
}
/** Either side: the operator (or the node) rejected a pending pairing. */
export interface TunnelPairRejectFrame {
  t: 'pair.reject'
  requestId: string
}
/** Node → Host: a pairing finished; the pending entry can be dropped. */
export interface TunnelPairCompleteFrame {
  t: 'pair.complete'
  requestId: string
  clientDeviceId: string
  clientIdentityKey: string
}
/** Either side: a paired device was revoked on the Host or reconciled from the node. */
export interface TunnelPairRevokedFrame {
  t: 'pair.revoked'
  clientDeviceId: string
}

export type TunnelFrame =
  | TunnelHelloFrame
  | TunnelHttpRequestFrame
  | TunnelHttpBodyFrame
  | TunnelHttpBodyEndFrame
  | TunnelHttpResponseFrame
  | TunnelHttpChunkFrame
  | TunnelHttpEndFrame
  | TunnelHttpErrorFrame
  | TunnelHttpCancelFrame
  | TunnelHttpResponsePauseFrame
  | TunnelHttpResponseResumeFrame
  | TunnelHttpRequestPauseFrame
  | TunnelHttpRequestResumeFrame
  | TunnelWsOpenFrame
  | TunnelWsAckFrame
  | TunnelWsFrameFrame
  | TunnelWsCloseFrame
  | TunnelWsPauseFrame
  | TunnelWsResumeFrame
  | TunnelPingFrame
  | TunnelPongFrame
  | TunnelPairRequestFrame
  | TunnelPairApproveFrame
  | TunnelPairRejectFrame
  | TunnelPairCompleteFrame
  | TunnelPairRevokedFrame

export type TunnelFrameType = TunnelFrame['t']

/** Frames a Host may send to a node. */
export const HOST_TO_NODE_FRAME_TYPES: ReadonlySet<TunnelFrameType> = new Set([
  'hello',
  'http.response',
  'http.chunk',
  'http.end',
  'http.error',
  'http.cancel',
  'http.request.pause',
  'http.request.resume',
  'ws.ack',
  'ws.frame',
  'ws.close',
  'ws.pause',
  'ws.resume',
  'ping',
  'pong',
  'pair.approve',
  'pair.reject',
  'pair.revoked',
])

export type TunnelFrameErrorCode = 'FRAME_TOO_LARGE' | 'FRAME_INVALID'

/** A malformed or oversized tunnel frame. The caller normally closes the tunnel. */
export class TunnelFrameError extends Error {
  readonly code: TunnelFrameErrorCode

  constructor(code: TunnelFrameErrorCode, message: string) {
    super(message)
    this.name = 'TunnelFrameError'
    this.code = code
  }
}

export interface DecodedTunnelFrame {
  frame: TunnelFrame
  payload: Uint8Array
}

const EMPTY = new Uint8Array(0)

const TUNNEL_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

function invalidFrame(message: string): never {
  throw new TunnelFrameError('FRAME_INVALID', message)
}

function isFrameRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function frameId(row: Record<string, unknown>) {
  if (typeof row.id !== 'string' || !TUNNEL_ID_PATTERN.test(row.id)) invalidFrame('隧道帧的 id 不合法。')
  return row.id
}

function frameString(row: Record<string, unknown>, field: string) {
  const value = row[field]
  if (typeof value !== 'string') invalidFrame(`隧道帧的 ${field} 不合法。`)
  return value
}

function frameNumber(row: Record<string, unknown>, field: string) {
  const value = row[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) invalidFrame(`隧道帧的 ${field} 不合法。`)
  return value
}

function frameBoolean(row: Record<string, unknown>, field: string) {
  const value = row[field]
  if (typeof value !== 'boolean') invalidFrame(`隧道帧的 ${field} 不合法。`)
  return value
}

function stringList(row: Record<string, unknown>, field: string): string[] {
  const values = row[field]
  if (!Array.isArray(values) || !values.every((item) => typeof item === 'string'))
    invalidFrame(`隧道帧的 ${field} 不合法。`)
  return values
}

function frameHeaders(row: Record<string, unknown>): TunnelHeaders {
  if (!isFrameRecord(row.headers)) invalidFrame('隧道帧的 headers 不合法。')
  return asTunnelHeaders(row.headers)
}

function requestFields(row: Record<string, unknown>) {
  const fields = { id: frameId(row), path: frameString(row, 'path'), headers: frameHeaders(row) }
  const device = row.relayDevice
  if (device === undefined) return fields
  if (!isFrameRecord(device) || typeof device.id !== 'string' || typeof device.name !== 'string')
    invalidFrame('隧道帧的 relayDevice 不合法。')
  return { ...fields, relayDevice: { id: device.id, name: device.name } }
}

function validateTunnelFrame(row: Record<string, unknown>): TunnelFrame {
  const t = row.t
  if (typeof t !== 'string' || !t) invalidFrame('隧道帧缺少类型。')
  switch (t) {
    case 'hello':
      return {
        t,
        hostId: frameString(row, 'hostId'),
        version: frameString(row, 'version'),
        tunnelProtocol: frameNumber(row, 'tunnelProtocol'),
        // Future peers may advertise additional capabilities. Only negotiate ones we implement.
        capabilities: stringList(row, 'capabilities').filter(
          (item) => item === 'http' || item === 'ws' || item === 'assets' || item === 'direct',
        ),
      }
    case 'http.request':
      return { t, ...requestFields(row), method: frameString(row, 'method') }
    case 'http.response':
      return { t, id: frameId(row), status: frameNumber(row, 'status'), headers: frameHeaders(row) }
    case 'http.error':
      return { t, id: frameId(row), code: frameString(row, 'code'), message: frameString(row, 'message') }
    case 'http.body':
    case 'http.body.end':
    case 'http.chunk':
    case 'http.end':
    case 'http.cancel':
    case 'http.response.pause':
    case 'http.response.resume':
    case 'http.request.pause':
    case 'http.request.resume':
    case 'ws.pause':
    case 'ws.resume':
      return { t, id: frameId(row) }
    case 'ws.open':
      return {
        t,
        ...requestFields(row),
        ...(row.protocols !== undefined && { protocols: stringList(row, 'protocols') }),
      }
    case 'ws.ack':
      return {
        t,
        id: frameId(row),
        ok: frameBoolean(row, 'ok'),
        ...(row.status !== undefined && { status: frameNumber(row, 'status') }),
        ...(row.protocol !== undefined && { protocol: frameString(row, 'protocol') }),
        ...(row.message !== undefined && { message: frameString(row, 'message') }),
        ...(row.headers !== undefined && { headers: frameHeaders(row) }),
      }
    case 'ws.frame':
      return {
        t,
        id: frameId(row),
        binary: frameBoolean(row, 'binary'),
        ...(row.fin !== undefined && { fin: frameBoolean(row, 'fin') }),
      }
    case 'ws.close':
      return {
        t,
        id: frameId(row),
        ...(row.code !== undefined && { code: frameNumber(row, 'code') }),
        ...(row.reason !== undefined && { reason: frameString(row, 'reason') }),
      }
    case 'ping':
    case 'pong':
      return { t, at: frameNumber(row, 'at') }
    case 'pair.request':
    case 'pair.complete': {
      const identity = {
        requestId: frameString(row, 'requestId'),
        clientDeviceId: frameString(row, 'clientDeviceId'),
        clientIdentityKey: frameString(row, 'clientIdentityKey'),
      }
      if (t === 'pair.complete') return { t, ...identity }
      return {
        t,
        ...identity,
        clientName: frameString(row, 'clientName'),
        verificationCode: frameString(row, 'verificationCode'),
        expiresAt: frameNumber(row, 'expiresAt'),
      }
    }
    case 'pair.approve':
    case 'pair.reject':
      return { t, requestId: frameString(row, 'requestId') }
    case 'pair.revoked':
      return { t, clientDeviceId: frameString(row, 'clientDeviceId') }
    default:
      return invalidFrame('未知的隧道帧类型。')
  }
}

/** Only compress large `ws.frame` messages; HTTP chunks are already HTTP-gzipped or raw binary. */
export function shouldCompressTunnelFrame(frame: TunnelFrame, payload?: Uint8Array): boolean {
  return frame.t === 'ws.frame' && (payload?.byteLength ?? 0) >= TUNNEL_WS_COMPRESS_THRESHOLD
}

/** Encode one frame. Oversized headers or payloads are rejected, never truncated. */
export function encodeTunnelFrame(frame: TunnelFrame, payload: Uint8Array = EMPTY): Buffer {
  if (payload.byteLength > TUNNEL_FRAME_PAYLOAD_MAX) {
    throw new TunnelFrameError('FRAME_TOO_LARGE', '隧道帧负载超过上限。')
  }
  const header = Buffer.from(JSON.stringify(frame), 'utf8')
  if (header.byteLength > TUNNEL_FRAME_HEADER_MAX) {
    throw new TunnelFrameError('FRAME_TOO_LARGE', '隧道帧头超过上限。')
  }
  const output = Buffer.allocUnsafe(4 + header.byteLength + payload.byteLength)
  output.writeUInt32BE(header.byteLength, 0)
  header.copy(output, 4)
  output.set(payload, 4 + header.byteLength)
  return output
}

/** Decode one full WSS message. Throws `TunnelFrameError` on anything malformed. */
export function decodeTunnelFrame(data: Uint8Array): DecodedTunnelFrame {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (bytes.byteLength < 4) throw new TunnelFrameError('FRAME_INVALID', '隧道帧不完整。')
  const headerLength = bytes.readUInt32BE(0)
  if (headerLength === 0) throw new TunnelFrameError('FRAME_INVALID', '隧道帧头为空。')
  if (headerLength > TUNNEL_FRAME_HEADER_MAX) throw new TunnelFrameError('FRAME_TOO_LARGE', '隧道帧头超过上限。')
  if (bytes.byteLength < 4 + headerLength) throw new TunnelFrameError('FRAME_INVALID', '隧道帧不完整。')
  const payload = bytes.subarray(4 + headerLength)
  if (payload.byteLength > TUNNEL_FRAME_PAYLOAD_MAX)
    throw new TunnelFrameError('FRAME_TOO_LARGE', '隧道帧负载超过上限。')
  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.subarray(4, 4 + headerLength).toString('utf8'))
  } catch {
    throw new TunnelFrameError('FRAME_INVALID', '隧道帧头不是 JSON。')
  }
  if (!isFrameRecord(parsed)) invalidFrame('隧道帧头不是对象。')
  return { frame: validateTunnelFrame(parsed), payload }
}

/** Split a body chunk into frame-sized payload slices; an empty chunk produces no frames. */
export function splitTunnelPayload(data: Uint8Array): Uint8Array[] {
  if (data.byteLength === 0) return []
  if (data.byteLength <= TUNNEL_FRAME_PAYLOAD_MAX) return [data]
  const slices: Uint8Array[] = []
  for (let offset = 0; offset < data.byteLength; offset += TUNNEL_FRAME_PAYLOAD_MAX) {
    slices.push(data.subarray(offset, Math.min(offset + TUNNEL_FRAME_PAYLOAD_MAX, data.byteLength)))
  }
  return slices
}

/**
 * Split one WebSocket message into tunnel frame payloads with `fin` markers.
 * Unlike HTTP body chunks, an empty WebSocket message still emits one final frame.
 */
export function splitTunnelWsPayload(data: Uint8Array): Array<{ payload: Uint8Array; fin: boolean }> {
  if (data.byteLength <= TUNNEL_FRAME_PAYLOAD_MAX) return [{ payload: data, fin: true }]
  const slices = splitTunnelPayload(data)
  return slices.map((payload, index) => ({ payload, fin: index === slices.length - 1 }))
}

export interface TunnelWsMessageAssembly {
  binary: boolean
  chunks: Uint8Array[]
  size: number
}

export type TunnelWsAssembleResult =
  | { status: 'message'; binary: boolean; data: Uint8Array; pending: undefined }
  | { status: 'pending'; pending: TunnelWsMessageAssembly }
  | { status: 'error'; code: 1002 | 1009; reason: string }

/** Reassemble `ws.frame` slices up to {@link TUNNEL_WS_MESSAGE_MAX}. Single-frame messages bypass buffering. */
export function assembleTunnelWsFrame(
  pending: TunnelWsMessageAssembly | undefined,
  frame: Pick<TunnelWsFrameFrame, 'binary' | 'fin'>,
  payload: Uint8Array,
): TunnelWsAssembleResult {
  const fin = frame.fin !== false
  if (!pending) {
    if (payload.byteLength > TUNNEL_WS_MESSAGE_MAX) {
      return { status: 'error', code: 1009, reason: 'message too large' }
    }
    if (fin) return { status: 'message', binary: frame.binary, data: payload, pending: undefined }
    return {
      status: 'pending',
      pending: { binary: frame.binary, chunks: [Buffer.from(payload)], size: payload.byteLength },
    }
  }
  if (pending.binary !== frame.binary) {
    return { status: 'error', code: 1002, reason: 'inconsistent fragmented frame type' }
  }
  const size = pending.size + payload.byteLength
  if (size > TUNNEL_WS_MESSAGE_MAX) {
    return { status: 'error', code: 1009, reason: 'message too large' }
  }
  pending.chunks.push(Buffer.from(payload))
  pending.size = size
  if (!fin) return { status: 'pending', pending }
  return {
    status: 'message',
    binary: pending.binary,
    data: Buffer.concat(pending.chunks, pending.size),
    pending: undefined,
  }
}

/** Copy a Node header record into the JSON-safe tunnel shape (numbers become strings). */
export function toTunnelHeaders(headers: Record<string, string | string[] | number | undefined>): TunnelHeaders {
  const output: TunnelHeaders = {}
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === 'string') output[name] = value
    else if (typeof value === 'number') output[name] = String(value)
    else if (Array.isArray(value)) output[name] = [...value]
  }
  return output
}

/** Validate headers decoded from a frame; anything unexpected is dropped (never trusted). */
export function asTunnelHeaders(value: unknown): TunnelHeaders {
  const output: TunnelHeaders = {}
  if (!isFrameRecord(value)) return output
  for (const [name, entry] of Object.entries(value)) {
    if (typeof entry === 'string') output[name] = entry
    else if (Array.isArray(entry) && entry.every((item) => typeof item === 'string')) output[name] = [...entry]
  }
  return output
}

export function bytesOf(data: Buffer | Buffer[] | ArrayBuffer): Buffer {
  if (Buffer.isBuffer(data)) return data
  return Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data)
}

/** A received WebSocket status such as 1005 or 1006 cannot be sent back on the wire. */
export function closeCode(code: number, fallback = 1011): number {
  return (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) ||
    (code >= 3000 && code <= 4999)
    ? code
    : fallback
}

export function closeReason(reason?: string | Uint8Array): string | undefined {
  const text = (typeof reason === 'string' ? reason : reason && Buffer.from(reason).toString('utf8'))?.trim()
  if (!text) return undefined
  if (Buffer.byteLength(text) <= 123) return text
  // Buffer.write stops before a partial UTF-8 character.
  const bytes = Buffer.alloc(123)
  const length = bytes.write(text)
  return bytes.toString('utf8', 0, length)
}
