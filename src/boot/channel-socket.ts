import { calculateSocketWireBytes, DIRECT_MAX_SOCKET_MESSAGE } from '../direct/protocol.js'

export { calculateSocketWireBytes }

/** Maximum bufferedAmount allowed on the underlying DataChannel before rejecting a socket write. */
export const DIRECT_MAX_BUFFERED_AMOUNT = 16 * 1024 * 1024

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
const encoder = new TextEncoder()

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
  extensions = ''
  protocol = ''
  bufferedAmount = 0

  private readonly sendQueue = new Set<{ data: QueuedSend; size: number }>()

  constructor(
    readonly url: string,
    private readonly sendText: (data: string) => void,
    private readonly sendBinary: (data: Uint8Array) => void,
    private readonly sendClose: (code: number, reason: string) => void,
  ) {
    super()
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
    // Reassembled messages and native replies own their buffer. Single-frame views still include a header.
    const buffer =
      data.buffer instanceof ArrayBuffer && data.byteLength === data.buffer.byteLength
        ? data.buffer
        : new Uint8Array(data).buffer
    const value = this.binaryType === 'blob' ? new Blob([buffer]) : buffer
    this.emit(new MessageEvent('message', { data: value }))
  }

  emitError(): void {
    this.emit(new Event('error'))
  }

  emitClose(code: number, reason: string, wasClean: boolean): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.bufferedAmount = 0
    this.sendQueue.clear()
    this.emit(new CloseEvent('close', { code, reason, wasClean }))
  }

  private async drainQueue(): Promise<void> {
    try {
      // The live iterator includes writes appended while a Blob is being read.
      for (const item of this.sendQueue) {
        const { data, size } = item
        if (typeof data === 'string') this.sendText(data)
        else {
          const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data
          if (this.readyState !== 1) return
          this.sendBinary(bytes)
        }
        if (this.readyState !== 1) return
        this.bufferedAmount -= size
        this.sendQueue.delete(item)
      }
    } catch {
      // An asynchronous write cannot throw back to send(). Never skip a failed frame.
      if (this.readyState === 1) {
        this.close(4001, 'Queued write failed')
        this.emitError()
        this.emitClose(1006, 'Queued write failed', false)
      }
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
    if (!this.sendQueue.size && !(item instanceof Blob)) {
      if (typeof item === 'string') this.sendText(item)
      else this.sendBinary(item)
      return
    }
    const size =
      typeof item === 'string' ? encoder.encode(item).length : item instanceof Blob ? item.size : item.byteLength
    if (this.bufferedAmount + size > DIRECT_MAX_BUFFERED_AMOUNT) throw new Error('直连发送队列已满。')
    this.bufferedAmount += size
    this.sendQueue.add({ data: item instanceof Uint8Array ? item.slice() : item, size })
    if (this.sendQueue.size === 1) void this.drainQueue()
  }

  close(code?: number, reason?: string): void {
    if (this.readyState >= 2) return
    this.readyState = 2
    this.bufferedAmount = 0
    this.sendQueue.clear()
    try {
      this.sendClose(code ?? 1000, reason ?? '')
    } catch {
      this.emitClose(1006, reason ?? '', false)
    }
  }
}
