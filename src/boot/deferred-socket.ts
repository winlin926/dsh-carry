/** Delay a secondary LAN connection while cellular is the only route.
 * Do not queue application writes. The caller still owns retry and cancellation.
 */
export class DeferredSocket extends EventTarget {
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  private socket?: WebSocket
  private cancelled = false
  private mode: BinaryType = 'blob'
  private readonly cancel: () => void
  constructor(
    readonly url: string,
    wait: (ready: () => void) => () => void,
    open: () => WebSocket,
  ) {
    super()
    this.cancel = wait(() => {
      if (this.cancelled) return
      try {
        const socket = open()
        this.socket = socket
        socket.binaryType = this.mode
        socket.onopen = () => this.emit(new Event('open'))
        socket.onmessage = (event) => this.emit(new MessageEvent('message', { data: event.data, origin: event.origin }))
        socket.onerror = () => this.emit(new Event('error'))
        socket.onclose = (event) =>
          this.emit(new CloseEvent('close', { code: event.code, reason: event.reason, wasClean: event.wasClean }))
      } catch {
        this.cancelled = true
        this.emit(new Event('error'))
        this.emit(new CloseEvent('close', { code: 1006 }))
      }
    })
  }
  get readyState() {
    return this.socket?.readyState ?? (this.cancelled ? this.CLOSED : this.CONNECTING)
  }
  get extensions() {
    return this.socket?.extensions ?? ''
  }
  get protocol() {
    return this.socket?.protocol ?? ''
  }
  get bufferedAmount() {
    return this.socket?.bufferedAmount ?? 0
  }
  get binaryType() {
    return this.mode
  }
  set binaryType(type: BinaryType) {
    this.mode = type
    if (this.socket) this.socket.binaryType = type
  }
  private emit(event: Event) {
    this.dispatchEvent(event)
    if (event.type === 'open') this.onopen?.(event)
    if (event.type === 'message') this.onmessage?.(event as MessageEvent)
    if (event.type === 'error') this.onerror?.(event)
    if (event.type === 'close') this.onclose?.(event as CloseEvent)
  }
  send(data: Parameters<WebSocket['send']>[0]) {
    if (!this.socket) throw new DOMException('WebSocket is not open', 'InvalidStateError')
    this.socket.send(data)
  }
  close(code?: number, reason?: string) {
    if (this.socket) return this.socket.close(code, reason)
    if (this.cancelled) return
    this.cancelled = true
    this.cancel()
    queueMicrotask(() => this.emit(new CloseEvent('close', { code: 1006 })))
  }
}
