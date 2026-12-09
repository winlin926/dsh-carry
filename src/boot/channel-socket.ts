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
  private readonly sendQueue: QueuedSend[] = []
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
    this.sendQueue.length = 0
    this.emit(new CloseEvent('close', { code, reason, wasClean }))
  }

  private deliverSync(item: string | Uint8Array): void {
    if (typeof item === 'string') this.sendText(item)
    else this.sendBinary(item)
  }

  private async drainQueue(): Promise<void> {
    if (this.draining) return
    this.draining = true
    try {
      while (this.sendQueue.length > 0) {
        if (this.readyState !== 1) {
          this.sendQueue.length = 0
          return
        }
        const item = this.sendQueue.shift()!
        if (typeof item === 'string' || item instanceof Uint8Array) {
          try {
            this.deliverSync(item)
          } catch {
            /* channel closed or backpressured while draining queued writes */
          }
          continue
        }
        let buffer: ArrayBuffer
        try {
          buffer = await item.arrayBuffer()
        } catch {
          continue
        }
        if (this.readyState !== 1) {
          this.sendQueue.length = 0
          return
        }
        try {
          this.sendBinary(new Uint8Array(buffer))
        } catch {
          /* channel closed or backpressured after Blob read */
        }
      }
    } finally {
      this.draining = false
      if (this.sendQueue.length > 0 && this.readyState === 1) {
        void this.drainQueue()
      }
    }
  }

  send(data: string | ArrayBufferLike | ArrayBufferView | Blob): void {
    if (this.readyState === 0) throw new DOMException('WebSocket is not open.', 'InvalidStateError')
    if (this.readyState !== 1) return

    const needsQueue = this.draining || this.sendQueue.length > 0
    if (typeof data === 'string') {
      if (!needsQueue) {
        this.sendText(data)
        return
      }
      this.sendQueue.push(data)
      void this.drainQueue()
      return
    }
    if (data instanceof ArrayBuffer) {
      if (!needsQueue) {
        this.sendBinary(new Uint8Array(data))
        return
      }
      // Snapshot bytes so caller reuse of the buffer does not corrupt queued frames.
      this.sendQueue.push(new Uint8Array(data).slice())
      void this.drainQueue()
      return
    }
    if (ArrayBuffer.isView(data)) {
      const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      if (!needsQueue) {
        this.sendBinary(view)
        return
      }
      this.sendQueue.push(view.slice())
      void this.drainQueue()
      return
    }
    this.sendQueue.push(data as Blob)
    void this.drainQueue()
  }

  close(code?: number, reason?: string): void {
    if (this.readyState >= 2) return
    this.readyState = 2
    this.sendQueue.length = 0
    try {
      this.sendClose(code ?? 1000, reason ?? '')
    } catch {
      this.emitClose(1006, reason ?? '', false)
    }
  }
}
