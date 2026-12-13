import { connect } from 'node:net'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { ProxyOptions } from './proxy.js'

/**
 * Forward a WebSocket upgrade by piping raw sockets, so HMR and socket.io work without a ws dependency.
 *
 * The handshake is rebuilt by hand for one reason: the Host and Origin headers must name the upstream.
 */
export function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer, options: ProxyOptions): void {
  const authority = (options.upstreamHost ?? '127.0.0.1') + ':' + options.upstreamPort
  const upstream = connect(options.upstreamPort, options.upstreamHost ?? '127.0.0.1', () => {
    const lines = [(req.method ?? 'GET') + ' ' + (req.url ?? '/') + ' HTTP/1.1']
    for (const [name, value] of Object.entries(req.headers)) {
      if (value === undefined) continue
      const key = name.toLowerCase()
      if (key === 'host') continue
      if (key === 'origin') {
        lines.push(key + ': http://' + authority)
        continue
      }
      if (Array.isArray(value)) for (const item of value) lines.push(key + ': ' + item)
      else lines.push(key + ': ' + value)
    }
    lines.push('host: ' + authority)
    upstream.write(lines.join('\r\n') + '\r\n\r\n')
    if (head.length) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  upstream.on('error', () => socket.destroy())
  upstream.on('close', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
}
