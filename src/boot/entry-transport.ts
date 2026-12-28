import { ChannelSocket } from './channel-socket.js'
import { getNativeBridge } from '../shared/native-bridge.js'

/** Android chooses the entry. The page passes relative paths, never the target origin or its cookie. */
export function createEntryTransport(
  fingerprint: string | undefined,
  changed: (entry: 'lan' | 'public', resume: boolean, generation: number) => void,
) {
  if (!fingerprint || !/\bDshCarry\//.test(navigator.userAgent) || typeof MessageChannel === 'undefined') return
  const { port1: port, port2 } = new MessageChannel()
  const register = () => window.postMessage({ type: 'dsh-carry-workspace', fingerprint }, location.origin, [port2])
  if (getNativeBridge()) register()
  else window.addEventListener('dsh-rc-native-ready', register, { once: true })

  type Reply = {
    failed?: boolean
    status?: number
    headers?: [string, string][]
    done?: boolean
    chunk?: Uint8Array
    protocol?: string
    message?: ArrayBuffer | string
    code?: number
    reason?: string
    wasClean?: boolean
  }
  let generation = 0
  let sequence = 0
  let remote = false
  let lost = false
  const pending = new Map<number, (reply: Reply) => void>()
  port.onmessage = ({ data }) => {
    if (data.type === 'entry' || data.type === 'lost') {
      lost = data.type === 'lost'
      remote = lost || data.remote
      generation = data.generation
      const previous = [...pending.values()]
      pending.clear()
      if (!lost) changed(data.entry, data.resume, generation)
      for (const reply of previous) reply({ failed: true })
    } else pending.get(data.id)?.(data)
  }
  const send = (id: number, op: string, fields?: object) => {
    if (lost) throw new TypeError('Connection lost')
    port.postMessage({ generation, id, op, ...fields })
  }
  const path = (url: URL) => url.pathname + url.search
  return {
    get active() {
      return remote
    },
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const current = generation
      const request = new Request(input instanceof Request ? input : new URL(String(input), location.href), init)
      const url = new URL(request.url)
      const { method, signal } = request
      const body =
        method === 'GET' || method === 'HEAD'
          ? undefined
          : typeof init?.body === 'string' || init?.body instanceof Blob
            ? init.body
            : await request.blob()
      signal.throwIfAborted()
      if (current !== generation || lost) throw new TypeError('Connection changed before dispatch')
      return new Promise<Response>((resolve, reject) => {
        const id = ++sequence
        let controller: ReadableStreamDefaultController<Uint8Array> | undefined
        const finish = () => {
          pending.delete(id)
          signal.removeEventListener('abort', abort)
        }
        const cancel = () => {
          finish()
          if (current === generation && !lost) send(id, 'cancel')
        }
        const abort = () => {
          cancel()
          if (controller) controller.error(signal.reason)
          else reject(signal.reason)
        }
        signal.addEventListener('abort', abort, { once: true })
        pending.set(id, ({ failed, status, headers, chunk, done }) => {
          if (done || failed) finish()
          if (failed) {
            const error = new TypeError('Connection lost')
            if (controller) controller.error(error)
            else reject(error)
          } else if (status) {
            const stream = done
              ? null
              : new ReadableStream<Uint8Array>({
                  start(next) {
                    controller = next
                  },
                  pull: () => send(id, 'pull'),
                  cancel,
                })
            resolve(new Response(stream, { status, headers }))
          } else if (done) controller?.close()
          else if (chunk) controller?.enqueue(chunk)
        })
        send(id, 'fetch', { method, path: path(url), headers: [...request.headers], body })
      })
    },
    socket(url: URL, protocols?: string | string[]) {
      const id = ++sequence
      const socket = new ChannelSocket(
        url.href,
        (body) => send(id, 'send', { body }),
        (body) => send(id, 'send', { body }),
        (code, reason) => send(id, 'close', { code, reason }),
      )
      socket.binaryType = 'blob'
      const receive = ({ failed, protocol, message, code, reason, wasClean }: Reply) => {
        if (failed || code !== undefined) {
          pending.delete(id)
          if (failed || code === 1006) socket.emitError()
          socket.emitClose(code ?? 1006, reason ?? '', !!wasClean)
        } else if (protocol !== undefined) socket.emitOpen(protocol)
        else if (typeof message === 'string') socket.emitText(message)
        else if (message) socket.emitBinary(new Uint8Array(message))
      }
      if (lost) queueMicrotask(() => receive({ failed: true }))
      else {
        pending.set(id, receive)
        send(id, 'socket', { path: path(url), protocols })
      }
      return socket as unknown as WebSocket
    },
  }
}
