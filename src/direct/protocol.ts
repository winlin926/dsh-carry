/**
 * The wire format of one direct (WebRTC DataChannel) connection between a paired phone and this
 * computer. It is deliberately the smallest thing that can carry the Host's ordinary HTTP and
 * WebSocket traffic: the phone speaks its normal requests, the computer answers with its normal
 * responses, and nothing above this layer learns that the public entry was not used.
 *
 * A frame is one DataChannel message:
 *   byte 0      frame type
 *   bytes 1-2   big-endian id length
 *   bytes 3..   id (ASCII)
 *   rest        payload: UTF-8 JSON for control frames, raw bytes for body frames
 *
 * Data frames stay within 16 KiB so no peer has to fragment SCTP; control frames may use
 * up to 64 KiB so a large response header set still fits in one frame.
 */

export const DIRECT_PROTOCOL = 2
/** Same-origin route the phone posts its offer to and polls for the answer. */
export const DIRECT_SIGNAL_PATH = '/rc/direct/signal'
/** Set by the bridge on every loopback request it makes; the gateway resolves it to a device. */
export const DIRECT_MARK = 'x-dsh-direct'
export const RELAY_MARK = 'x-dsh-relay'
/** Largest payload carried by one frame. */
export const DIRECT_MAX_FRAME = 16 * 1024
/** Largest payload carried by one control (JSON) frame. */
export const DIRECT_MAX_CONTROL_FRAME = 64 * 1024
export const DIRECT_MAX_SOCKET_MESSAGE = 32 * 1024 * 1024
/** A request that the phone stops reading may not hold the channel forever. */
export const DIRECT_REQUEST_TIMEOUT_MS = 120_000
/** How long an unanswered offer stays usable. */
export const DIRECT_SIGNAL_TTL_MS = 60_000

// The position plus one is the frame number on the wire.
const FRAME_TYPES = [
  'open',
  'body',
  'end',
  'result',
  'chunk',
  'done',
  'fail',
  'cancel',
  'ws.open',
  'ws.ack',
  'ws.text',
  'ws.bin',
  'ws.cont',
  'ws.close',
  'ping',
  'pong',
  'hello',
  'pause',
  'resume',
] as const
export type DirectFrameType = (typeof FRAME_TYPES)[number]

/** Frames that carry raw body or WebSocket bytes and must stay inside one SCTP packet. */
const DATA_FRAME_TYPES: ReadonlySet<DirectFrameType> = new Set(['body', 'chunk', 'ws.text', 'ws.bin', 'ws.cont'])

function maxPayloadFor(t: DirectFrameType): number {
  return DATA_FRAME_TYPES.has(t) ? DIRECT_MAX_FRAME : DIRECT_MAX_CONTROL_FRAME
}

export interface DirectFrame {
  t: DirectFrameType
  id: string
  /** Raw bytes, or the UTF-8 bytes of the control frame's JSON. */
  payload: Uint8Array
}

// Each socket fragment starts with FIN. Even an empty message needs one frame.
const SOCKET_CHUNK = DIRECT_MAX_FRAME - 1

export function calculateSocketWireBytes(id: string, payloadBytes: number): number {
  const frames = Math.max(1, Math.ceil(payloadBytes / SOCKET_CHUNK))
  return payloadBytes + frames * (4 + id.length)
}

export function sendSocketFrames(id: string, data: Uint8Array, binary: boolean, send: (frame: DirectFrame) => void) {
  let type: DirectFrameType = binary ? 'ws.bin' : 'ws.text'
  let offset = 0
  do {
    const end = Math.min(offset + SOCKET_CHUNK, data.length)
    const payload = new Uint8Array(end - offset + 1)
    payload[0] = Number(end === data.length)
    payload.set(data.subarray(offset, end), 1)
    send({ t: type, id, payload })
    type = 'ws.cont'
    offset = end
  } while (offset < data.length)
}

export interface DirectSocket<T> {
  socket: T
  partial?: { binary: boolean; chunks: Uint8Array[]; size: number }
}

/** One socket owns its partial message. Numbers are WebSocket close codes. */
export function readSocketMessage(
  state: DirectSocket<unknown>,
  { t, payload }: DirectFrame,
): { binary: boolean; data: Uint8Array } | 1002 | 1009 | undefined {
  const partial = state.partial
  const fin = payload[0]
  if ((fin !== 0 && fin !== 1) || (t === 'ws.cont') !== !!partial) {
    state.partial = undefined
    return 1002
  }
  const chunk = payload.subarray(1)
  const binary = partial?.binary ?? t === 'ws.bin'
  if (fin && !partial) return { binary, data: chunk }
  state.partial ??= { binary, chunks: [], size: 0 }
  const message = state.partial
  message.size += chunk.length
  if (message.size > DIRECT_MAX_SOCKET_MESSAGE) {
    state.partial = undefined
    return 1009
  }
  if (!fin) {
    // Each fragment belongs to a separate DataChannel message. Join the views only at FIN.
    if (chunk.length) message.chunks.push(chunk)
    return
  }
  state.partial = undefined
  const data = new Uint8Array(message.size)
  let offset = 0
  for (const part of message.chunks) {
    data.set(part, offset)
    offset += part.length
  }
  data.set(chunk, offset)
  return { binary, data }
}

export class DirectFrameError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'DirectFrameError'
  }
}

const ID = /^[A-Za-z0-9_-]{1,64}$/
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export function encodeDirectFrame(frame: DirectFrame): Uint8Array<ArrayBuffer> {
  const code = FRAME_TYPES.indexOf(frame.t) + 1
  if (!code) throw new DirectFrameError('UNKNOWN_TYPE', '未知的直连帧类型。')
  if (!ID.test(frame.id)) throw new DirectFrameError('BAD_ID', '直连帧的 id 不合法。')
  if (frame.payload.length > maxPayloadFor(frame.t))
    throw new DirectFrameError('FRAME_TOO_LARGE', '直连帧超过大小上限。')
  const id = frame.id
  const out = new Uint8Array(3 + id.length + frame.payload.length)
  out[0] = code
  out[1] = id.length >> 8
  out[2] = id.length & 0xff
  // IDs are validated ASCII. Write them directly into the packet without a second allocation.
  for (let i = 0; i < id.length; i++) out[3 + i] = id.charCodeAt(i)
  out.set(frame.payload, 3 + id.length)
  return out
}

export function decodeDirectFrame(bytes: Uint8Array): DirectFrame {
  if (bytes.length < 3) throw new DirectFrameError('FRAME_INVALID', '直连帧过短。')
  const t = FRAME_TYPES[bytes[0]! - 1]
  if (!t) throw new DirectFrameError('UNKNOWN_TYPE', '未知的直连帧类型。')
  const length = (bytes[1]! << 8) | bytes[2]!
  if (length > 64 || bytes.length < 3 + length) throw new DirectFrameError('FRAME_INVALID', '直连帧的 id 长度不合法。')
  const id = String.fromCharCode(...bytes.subarray(3, 3 + length))
  if (!ID.test(id)) throw new DirectFrameError('BAD_ID', '直连帧的 id 不合法。')
  const payload = bytes.subarray(3 + length)
  if (payload.length > maxPayloadFor(t)) throw new DirectFrameError('FRAME_TOO_LARGE', '直连帧超过大小上限。')
  return { t, id, payload }
}

export function controlPayload(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value))
}

export function readControl(frame: DirectFrame): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(decoder.decode(frame.payload) || '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return value as Record<string, unknown>
  } catch {
    return {}
  }
}
