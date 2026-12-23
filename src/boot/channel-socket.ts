import { DIRECT_MAX_FRAME, DIRECT_MAX_SOCKET_MESSAGE } from '../direct/protocol.js'

/** Maximum bufferedAmount allowed on the underlying DataChannel before rejecting a socket write. */
export const DIRECT_MAX_BUFFERED_AMOUNT = 16 * 1024 * 1024

/** Compute total wire bytes (including per-frame header + FIN byte) for a chunked socket message. */
export function calculateSocketWireBytes(id: string, payloadBytes: number): number {
  const chunkLimit = DIRECT_MAX_FRAME - 1
  const frames = Math.max(1, Math.ceil(payloadBytes / chunkLimit))
  return payloadBytes + frames * (4 + id.length)
}

/** Validate message size and DataChannel headroom before emitting any frames of a socket message. */
export function assertSocketSendCapacity(
  channel: Pick<RTCDataChannel, 'readyState' | 'bufferedAmount'> | undefined,
  id: string,
  payloadBytes: number,
): void {
  if (channel?.readyState !== 'open') throw new Error('直连通道不可用。')
  if (payloadBytes > DIRECT_MAX_SOCKET_MESSAGE) throw new Error('直连消息超过大小限制。')
  const wireBytes = calculateSocketWireBytes(id, payloadBytes)
  if (channel.bufferedAmount + wireBytes > DIRECT_MAX_BUFFERED_AMOUNT) {
    throw new Error('直连发送队列已满。')
  }
}

type QueuedSend = string | Uint8Array | Blob

/** One WebSocket carried over the direct DataChannel, shaped like the browser's own WebSocket. */
export class ChannelSocket extends EventTarget {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3

  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3

  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  binaryType: BinaryType = 'arraybuffer'
  readonly url: string
  extensions = ''
  protocol = ''
  bufferedAmount = 0

  private readonly sendText: (data: string) => void
  private readonly sendBinary: (data: Uint8Array) => void
  private readonly sendClose: (code: number, reason: string) => void
  private readonly sendQueue: { data: QueuedSend; size: number }[] = []
  private draining = false

  constructor(
    url: string,
    sendText: (data: string) => void,
    sendBinary: (data: Uint8Array) => void,
    sendClose: (code: number, reason: string) => void,
  ) {
    super()
    this.url = url
    this.sendText = sendText
    this.sendBinary = sendBinary
    this.sendClose = sendClose
  }

  emit(event: Event): void {
    this.dispatchEvent(event)
    if (event.type === 'open') this.onopen?.(event)
    else if (event.type === 'message') this.onmessage?.(event as MessageEvent)
    else if (event.type === 'close') this.onclose?.(event as CloseEvent)
    else if (event.type === 'error') this.onerror?.(event)
  }

  emitOpen(protocol: string): void {
    if (this.readyState !== 0) return
    this.protocol = protocol
    this.readyState = 1
    this.emit(new Event('open'))
  }

  emitText(data: string): void {
    if (this.readyState === 1) this.emit(new MessageEvent('message', { data }))
  }

  emitBinary(data: Uint8Array): void {
    if (this.readyState !== 1) return
    const copy = data.slice()
    const value = this.binaryType === 'blob' ? new Blob([copy]) : copy.buffer
    this.emit(new MessageEvent('message', { data: value }))
  }

  emitError(): void {
    this.emit(new Event('error'))
  }

  emitClose(code: number, reason: string, wasClean: boolean): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.bufferedAmount = 0
    this.sendQueue.length = 0
    this.emit(new CloseEvent('close', { code, reason, wasClean }))
  }

  private async drainQueue(): Promise<void> {
    this.draining = true
    try {
      while (this.readyState === 1 && this.sendQueue.length) {
        const { data, size } = this.sendQueue[0]!
        if (typeof data === 'string') this.sendText(data)
        else {
          const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data
          if (this.readyState !== 1) return
          this.sendBinary(bytes)
        }
        if (this.readyState !== 1) return
        this.bufferedAmount -= size
        this.sendQueue.shift()
      }
    } catch {
      // An asynchronous write cannot throw back to send(). Never skip a failed frame.
      if (this.readyState === 1) {
        this.close(4001, 'Queued write failed')
        this.emitError()
        this.emitClose(1006, 'Queued write failed', false)
      }
    } finally {
      this.draining = false
    }
  }

  send(data: string | ArrayBufferLike | ArrayBufferView | Blob): void {
    if (this.readyState === 0) throw new DOMException('WebSocket is not open.', 'InvalidStateError')
    if (this.readyState !== 1) return
    const item =
      typeof data === 'string' || data instanceof Blob
        ? data
        : ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data)
    if (!this.draining && !(item instanceof Blob)) {
      if (typeof item === 'string') this.sendText(item)
      else this.sendBinary(item)
      return
    }
    const size =
      typeof item === 'string'
        ? new TextEncoder().encode(item).length
        : item instanceof Blob
          ? item.size
          : item.byteLength
    if (this.bufferedAmount + size > DIRECT_MAX_BUFFERED_AMOUNT) throw new Error('直连发送队列已满。')
    this.bufferedAmount += size
    this.sendQueue.push({ data: item instanceof Uint8Array ? item.slice() : item, size })
    if (!this.draining) void this.drainQueue()
  }

  close(code?: number, reason?: string): void {
    if (this.readyState >= 2) return
    this.readyState = 2
    this.bufferedAmount = 0
    this.sendQueue.length = 0
    try {
      this.sendClose(code ?? 1000, reason ?? '')
    } catch {
      this.emitClose(1006, reason ?? '', false)
    }
  }
}
