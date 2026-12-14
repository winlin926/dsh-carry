import { request as httpRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { request as httpsRequest } from 'node:https'

export function loopbackOrigin(port: number): URL {
  return new URL(`http://127.0.0.1:${port}`)
}

export function webServerOrigin(server: { getOrigin?: () => string; port?: number }): URL {
  if (server.getOrigin) return new URL(server.getOrigin())
  if (!server.port) throw new Error('DSH WebServer 尚未就绪。')
  return loopbackOrigin(server.port)
}

export function upstreamRequest(origin: URL, options: RequestOptions, callback?: (response: IncomingMessage) => void) {
  // Keep the path separate so a remote request cannot change the WebServer authority.
  const request = origin.protocol === 'https:' ? httpsRequest : httpRequest
  return request(origin, options, callback)
}

export function upstreamWebSocket(origin: URL, path: string): string {
  return (origin.protocol === 'https:' ? 'wss://' : 'ws://') + origin.host + path
}

export function rewriteLocation(headers: { location?: string }, origin: URL): void {
  if (!headers.location) return
  try {
    const target = new URL(headers.location, origin)
    if (target.origin === origin.origin) headers.location = target.pathname + target.search + target.hash
  } catch {
    delete headers.location
  }
}

/** Set by every remote leg on requests it forwards; the Host's local-only handlers refuse it. */
export const REMOTE_MARK = 'x-dsh-rc-remote'

export interface UpstreamRequestOptions {
  upstreamOrigin: URL
  /** The Host session cookie (`dsh_rc=...`) that authenticates this Host to its own loopback leg. */
  cookie: string
  /** Overrides {@link REMOTE_MARK}; only tests have a reason to. */
  mark?: string
}

/**
 * Headers a remote request may never carry into the loopback leg: its own Host, cookies and
 * credentials, anything that describes the remote connection (hop-by-hop or fetch metadata), and
 * the browser's WebSocket handshake fields, which the loopback `ws` client supplies itself.
 */
const BLOCKED = new Set([
  'host',
  'cookie',
  'authorization',
  'origin',
  'referer',
  'connection',
  'upgrade',
  'accept-encoding',
  'forwarded',
  'sec-fetch-site',
  'sec-websocket-key',
  'sec-websocket-version',
  'sec-websocket-extensions',
  'sec-websocket-protocol',
])

/**
 * Build the headers of one loopback request from the remote request's headers.
 *
 * `x-forwarded-*` and `x-dsh*` are proxy/Host metadata and never cross inward; everything else is
 * kept byte for byte, including array values such as `set-cookie`, while `undefined` entries are
 * skipped. The injected envelope is what makes the loopback leg authenticate as this Host:
 * `host`, the Host session `cookie`, {@link REMOTE_MARK}, `origin`, `sec-fetch-site` and
 * `accept-encoding: identity` (responses must reach the remote caller in their stored bytes).
 */
export function upstreamRequestHeaders(
  req: { headers: Record<string, string | string[] | undefined> },
  options: UpstreamRequestOptions,
): Record<string, string | string[]> {
  const headers: Record<string, string | string[]> = {}
  for (const [name, value] of Object.entries(req.headers)) {
    const key = name.toLowerCase()
    if (value !== undefined && !BLOCKED.has(key) && !key.startsWith('x-forwarded') && !key.startsWith('x-dsh'))
      headers[key] = value
  }
  const { host, origin } = options.upstreamOrigin
  return {
    ...headers,
    host,
    cookie: options.cookie,
    [options.mark ?? REMOTE_MARK]: '1',
    origin,
    'sec-fetch-site': 'same-origin',
    'accept-encoding': 'identity',
  }
}
