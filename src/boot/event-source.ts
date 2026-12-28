export function installEventSource({
  globals,
  unavailable,
  waitForLan,
  yieldToSession,
  probe,
}: {
  globals: Record<string, unknown>
  unavailable: () => boolean
  waitForLan: (start: () => void) => () => void
  yieldToSession: () => boolean
  probe: () => void
}) {
  // EventSource uses one authenticated WS carrier for both LAN and fixed-domain connections.
  const NativeSocket = window.WebSocket
  const NativeEventSource = globals.EventSource as typeof EventSource
  class RemoteEventSource extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 2
    readonly CONNECTING = 0
    readonly OPEN = 1
    readonly CLOSED = 2
    readyState = 0
    url: string
    withCredentials: boolean
    onopen: ((event: Event) => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror: ((event: Event) => void) | null = null
    private socket?: WebSocket
    private timer?: ReturnType<typeof setTimeout>
    private lastId = ''
    private retry = 3000
    private backoff = 0
    private paused = false
    private readonly onEntryChanged = () => {
      clearTimeout(this.timer)
      this.timer = undefined
      this.offPriority?.()
      this.offPriority = undefined
      this.readyState = this.CONNECTING
      const previous = this.socket
      this.socket = undefined
      previous?.close()
      this.paused = true
      this.onResume()
    }
    private readonly onResume = (): void => {
      if (this.readyState === 2 || document.hidden || unavailable() || (!this.paused && this.timer === undefined))
        return
      clearTimeout(this.timer)
      this.timer = undefined
      this.backoff = 0
      this.connect()
    }
    constructor(url: string | URL, init?: EventSourceInit) {
      super()
      this.url = new URL(String(url), location.href).href
      this.withCredentials = init?.withCredentials ?? false
      document.addEventListener('visibilitychange', this.onResume)
      window.addEventListener('online', this.onResume)
      window.addEventListener('dsh-rc-network-changed', this.onResume)
      window.addEventListener('dsh-rc-entry-changed', this.onEntryChanged)
      this.connect()
    }
    private emit(event: Event): void {
      this.dispatchEvent(event)
      if (event.type === 'open') this.onopen?.(event)
      else if (event.type === 'error') this.onerror?.(event)
      else if (event.type === 'message') this.onmessage?.(event as MessageEvent)
    }
    private offPriority?: () => void
    private connect(waitForSession = true): void {
      if (this.readyState === 2 || this.offPriority) return
      this.paused = unavailable()
      if (this.paused) return
      // Gecko serializes handshakes per address. Let the session go first after
      // Wi-Fi returns, with a deadline for hosts that never bind the session API.
      if (waitForSession && yieldToSession()) {
        const start = () => {
          this.offPriority = undefined
          this.connect(false)
        }
        this.offPriority = waitForLan(start)
        return
      }
      const url = new URL('/rc/sse', location.href)
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
      const source = new URL(this.url)
      url.searchParams.set('path', source.pathname + source.search)
      if (this.lastId) url.searchParams.set('lastEventId', this.lastId)
      const socket = new NativeSocket(url)
      this.socket = socket
      // Only a completed block commits its ID. Fragments belong to this connection.
      let id = this.lastId
      let type = 'message'
      const data: string[] = []
      let partial = ''
      let first = true
      let afterCR = false
      socket.onmessage = (event) => {
        if (this.readyState === 2 || socket !== this.socket) return
        let frame: { type?: string; data?: string; retryable?: boolean }
        try {
          frame = JSON.parse(event.data)
        } catch {
          return
        }
        if (!frame) return
        if (frame.type === 'ready') {
          this.readyState = 1
          this.backoff = 0
          this.emit(new Event('open'))
          return
        }
        if (frame.type === 'error') {
          if (!frame.retryable) this.close()
          this.emit(new Event('error'))
          return
        }
        if (frame.type !== 'chunk' || typeof frame.data !== 'string' || !frame.data) return
        let chunk = frame.data
        if ((first && chunk.startsWith('\uFEFF')) || (afterCR && chunk.startsWith('\n'))) chunk = chunk.slice(1)
        first = false
        afterCR = chunk.endsWith('\r')
        // Split only the new text, so a long line arriving in pieces is scanned once.
        const lines = chunk.split(/\r\n?|\n/)
        lines[0] = partial + lines[0]
        partial = lines.pop()!
        for (const line of lines) {
          if (!line) {
            this.lastId = id
            const message = data.length
              ? new MessageEvent(type, { data: data.join('\n'), lastEventId: id, origin: location.origin })
              : undefined
            type = 'message'
            data.length = 0
            if (message) this.emit(message)
            if (this.readyState === this.CLOSED) return
            continue
          }
          const colon = line.indexOf(':')
          const field = colon < 0 ? line : line.slice(0, colon)
          const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
          if (field === 'data') data.push(value)
          else if (field === 'event') type = value || 'message'
          else if (field === 'id' && !value.includes('\0')) id = value
          else if (field === 'retry' && /^\d+$/.test(value)) this.retry = Math.min(30000, Math.max(500, Number(value)))
        }
      }
      socket.onerror = () => {
        if (socket === this.socket && this.readyState !== this.CLOSED) this.emit(new Event('error'))
      }
      // A sleeping computer or a restarting Host comes back in minutes, not in one fixed interval:
      // every failed attempt waits twice as long as the one before, up to 30s, and a live
      // connection resets the wait.
      socket.onclose = () => {
        if (this.socket !== socket) return
        this.socket = undefined
        if (this.readyState !== 2) {
          this.readyState = 0
          this.backoff = Math.min(30000, this.backoff ? this.backoff * 2 : this.retry)
          probe()
          this.timer = setTimeout(() => {
            this.timer = undefined
            this.connect()
          }, this.backoff)
        }
      }
    }
    close(): void {
      this.readyState = 2
      this.offPriority?.()
      this.offPriority = undefined
      clearTimeout(this.timer)
      this.timer = undefined
      document.removeEventListener('visibilitychange', this.onResume)
      window.removeEventListener('online', this.onResume)
      window.removeEventListener('dsh-rc-network-changed', this.onResume)
      window.removeEventListener('dsh-rc-entry-changed', this.onEntryChanged)
      this.socket?.close()
    }
  }
  globals.EventSource = new Proxy(RemoteEventSource, {
    construct(_Target, args: [string | URL, EventSourceInit?]) {
      const [url, init] = args
      const resolved = new URL(String(url), location.href).href
      // The carrier only carries this origin. Anywhere else the browser's own EventSource owns the
      // cross-origin rules: it reports a refusal as an error event and honours CORS.
      if (new URL(resolved).origin !== location.origin) return new NativeEventSource(url, init)
      return new RemoteEventSource(url, init)
    },
  })
}
