import { STATUS_CODES } from 'node:http'
import type { Duplex } from 'node:stream'
import { ApiError } from '../errors.js'
import type { TunnelHeaders } from '../../../src/remote/tunnel-protocol.js'

export const HOST_OFFLINE_MESSAGE = '自建服务器已连接，但本机没有响应。请确认 DSH 正在运行。'
export const TUNNEL_CLOSED_MESSAGE = '隧道已断开，请重试。'
export const TUNNEL_TIMEOUT_MESSAGE = '隧道请求超时，请稍后再试。'
export const TUNNEL_CANCELLED_MESSAGE = '隧道请求已取消。'
export const TUNNEL_ERROR_MESSAGE = '隧道返回错误，请稍后再试。'
export const TOO_MANY_TUNNEL_REQUESTS_MESSAGE = '隧道请求过多，请稍后再试。'
export const SESSION_REQUIRED_MESSAGE = '请先完成设备配对后再访问此节点。'

/** Shared concurrent-request accounting between HTTP and WebSocket proxies. */
export interface TunnelCapacity {
  acquire(deviceId: string, hostId: string): void
  release(deviceId: string, hostId: string): void
}

export function hostOfflineError(): ApiError {
  return new ApiError(503, 'HOST_OFFLINE', HOST_OFFLINE_MESSAGE)
}

export function tooManyTunnelRequestsError(): ApiError {
  return new ApiError(429, 'TOO_MANY_REQUESTS', TOO_MANY_TUNNEL_REQUESTS_MESSAGE, 1_000)
}

/** Remove the relay's own session cookie before forwarding a request to the Host. */
export function stripSessionCookie(headers: TunnelHeaders): TunnelHeaders {
  const cookie = headers.cookie
  if (cookie === undefined) return headers
  const remaining = (value: string): string[] =>
    value
      .split(';')
      .map((part) => part.trim())
      .filter((part) => {
        if (part.length === 0) return false
        const index = part.indexOf('=')
        const name = index < 0 ? part : part.slice(0, index).trim()
        return name !== 'dsh_session'
      })
  const parts = Array.isArray(cookie) ? cookie.flatMap(remaining) : remaining(cookie)
  if (parts.length === 0) {
    const rest = { ...headers }
    delete rest.cookie
    return rest
  }
  return { ...headers, cookie: parts.join('; ') }
}

export function rejectUpgrade(socket: Duplex, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  socket.once('error', () => socket.destroy())
  socket.end(
    [
      `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Error'}`,
      'content-type: application/json; charset=utf-8',
      `content-length: ${Buffer.byteLength(payload)}`,
      'connection: close',
      '',
      payload,
    ].join('\r\n'),
    () => socket.destroy(),
  )
}
