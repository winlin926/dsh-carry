import { createHash } from 'node:crypto'
import type { ServerResponse } from 'node:http'

/** Runs in an empty, authenticated tab on the selected origin. The tab owns its cookies.
 * Only the built-in extension in that tab receives the other end of the channel. */
function serveRoute() {
  const { port1: port, port2 } = new MessageChannel()
  const sockets = new Map<number, WebSocket>()
  const reads = new Map<number, AbortController>()
  const readers = new Map<number, ReadableStreamDefaultReader<Uint8Array>>()
  port.onmessage = async ({ data }) => {
    const { id, op } = data
    const reply = (fields: object) => port.postMessage({ id, ...fields })
    try {
      if (op === 'cancel') {
        reads.get(id)?.abort()
        reads.delete(id)
        readers.delete(id)
        return
      }
      if (op === 'pull') {
        const reader = readers.get(id)
        if (!reader) return
        const { done, value } = await reader.read()
        if (done) {
          readers.delete(id)
          reads.delete(id)
        }
        reply({ done, chunk: value })
        return
      }
      if (op === 'close') return sockets.get(id)?.close(data.code, data.reason)
      if (op === 'send') {
        const socket = sockets.get(id)
        if (socket?.readyState !== WebSocket.OPEN) throw new Error()
        socket.send(data.body)
        return
      }
      const url = new URL(data.path, location.origin)
      if (url.origin !== location.origin || url.username || url.password) throw new Error()
      const api = url.pathname.startsWith('/api/')
      if (op === 'socket') {
        if (!api && url.pathname !== '/rc/sse') throw new Error()
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
        const socket = new WebSocket(url, data.protocols)
        sockets.set(id, socket)
        socket.binaryType = 'arraybuffer'
        socket.onopen = () => reply({ protocol: socket.protocol })
        socket.onmessage = (event) => reply({ message: event.data })
        socket.onclose = ({ code, reason, wasClean }) => {
          sockets.delete(id)
          reply({ code, reason, wasClean })
        }
        return
      }
      if (op !== 'fetch' || (!api && !/^\/rc\/(?:ping|preview-access|workspace-file)$/.test(url.pathname)))
        throw new Error()
      const controller = new AbortController()
      reads.set(id, controller)
      const response = await fetch(url, {
        method: data.method,
        headers: data.headers,
        body: data.body,
        cache: 'no-store',
        mode: 'same-origin',
        redirect: 'error',
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      const { status, headers } = response
      const body = data.method === 'HEAD' || [204, 205, 304].includes(status) ? null : response.body
      if (body) readers.set(id, body.getReader())
      else reads.delete(id)
      reply({ status, headers: [...headers], done: !body })
    } catch {
      reads.delete(id)
      readers.delete(id)
      sockets.get(id)?.close()
      sockets.delete(id)
      reply({ failed: true })
    }
  }
  window.postMessage('dsh-carry-route', location.origin, [port2])
}

const script = `(${serveRoute.toString()})()`
const hash = createHash('sha256').update(script).digest('base64')

export function sendRoutePage(res: ServerResponse, fingerprint: string | undefined) {
  if (!fingerprint || !/^[a-f0-9]{32}$/.test(fingerprint)) {
    res.writeHead(404).end()
    return
  }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'content-security-policy': `default-src 'none'; frame-ancestors 'none'; connect-src 'self' ws: wss:; script-src 'sha256-${hash}'`,
  })
  res.end(`<!doctype html><html data-dsh-computer="${fingerprint}"><script>${script}</script></html>`)
}
