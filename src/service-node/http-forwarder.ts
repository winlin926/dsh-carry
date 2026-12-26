import { rewriteLocation, upstreamRequest } from '../upstream-http.js'
import type { ClientRequest, IncomingMessage } from 'node:http'
import type { Transform } from 'node:stream'
import { constants, createGzip } from 'node:zlib'
import { safePath } from '../gateway.js'
import { gzipFor } from '../http.js'
import {
  TUNNEL_BACKPRESSURE_HIGH_WATER,
  TUNNEL_MAX_REQUESTS_PER_HOST,
  TUNNEL_REQUEST_TIMEOUT_MS,
  splitTunnelPayload,
  type TunnelHeaders,
  type TunnelRelayDevice,
} from '../remote/tunnel-protocol.js'
import type { ServiceTunnelIo } from './forward-shared.js'

/** Connection response headers that describe the Host<->node hop, never the response itself. */
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection'])
/** Headers that must never cross from a tunneled Host into the relay's browser cookie jar. */
const STRIPPED_RESPONSE_HEADERS = new Set(['set-cookie'])
/** Ask the node to stop sending request body frames above this much queued upstream data. */
const REQUEST_QUEUE_HIGH_WATER = 1024 * 1024
/** Defensive ceiling: an upload that queues more than this is aborted. */
const MAX_REQUEST_QUEUE = 64 * 1024 * 1024

interface HttpCall {
  request: ClientRequest
  response?: IncomingMessage
  gzip?: Transform
  /** Paused because the tunnel socket itself is congested. */
  paused: boolean
  /** Paused because the node asked the Host to stop reading the response. */
  flowPaused: boolean
  requestPaused: boolean
  drainListener?: () => void
  finished: boolean
}

/** Forwards tunneled HTTP requests to loopback DSH and streams chunks back with backpressure. */
export class ServiceHttpForwarder {
  private readonly calls = new Map<string, HttpCall>()

  constructor(private readonly io: ServiceTunnelIo) {}

  open(id: string, method: string, path: string, headers: TunnelHeaders, device?: TunnelRelayDevice): void {
    if (this.calls.has(id)) {
      this.io.send({ t: 'http.error', id, code: 'DUPLICATE_REQUEST', message: '请求编号重复。' })
      return
    }
    if (this.calls.size >= TUNNEL_MAX_REQUESTS_PER_HOST) {
      this.io.send({ t: 'http.error', id, code: 'TOO_MANY_REQUESTS', message: '同时进行的远程请求过多，请稍后再试。' })
      return
    }
    let origin: URL
    let request: ClientRequest
    try {
      const target = safePath(path) ? this.io.resolveTarget(headers, device) : undefined
      if (!target) {
        this.io.send({
          t: 'http.response',
          id,
          status: 403,
          headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
        })
        this.io.send({ t: 'http.chunk', id }, Buffer.from('{"code":"unpaired"}'))
        this.io.send({ t: 'http.end', id })
        return
      }
      origin = target.origin
      request = upstreamRequest(origin, { path, method, headers: target.headers })
    } catch {
      this.io.send({ t: 'http.error', id, code: 'UPSTREAM_FAILED', message: '本机 DSH 没有接受这个请求。' })
      return
    }
    const call: HttpCall = { request, paused: false, flowPaused: false, requestPaused: false, finished: false }
    this.calls.set(id, call)
    const fail = (): void => {
      if (call.finished) return
      call.finished = true
      this.detachDrain(call)
      this.calls.delete(id)
      call.gzip?.destroy()
      call.response?.destroy()
      call.request.destroy()
      this.io.send({ t: 'http.error', id, code: 'UPSTREAM_FAILED', message: '本机 DSH 没有完成这个请求。' })
    }
    request.setTimeout(TUNNEL_REQUEST_TIMEOUT_MS, () => request.destroy(new Error('上游请求超时。')))
    request.on('error', fail)
    request.on('response', (response) => {
      if (call.finished) {
        response.destroy()
        return
      }
      call.response = response
      if (response.headers['content-type']?.toLowerCase().includes('text/event-stream')) request.setTimeout(0)
      rewriteLocation(response.headers, origin)
      const outgoing: TunnelHeaders = {}
      for (const [name, value] of Object.entries(response.headers)) {
        const lower = name.toLowerCase()
        if (value === undefined || HOP_BY_HOP.has(lower) || STRIPPED_RESPONSE_HEADERS.has(lower)) continue
        outgoing[name] = value
      }
      const rawAcceptEncoding = headers['accept-encoding']
      const normalizedAcceptEncoding = (
        Array.isArray(rawAcceptEncoding) ? rawAcceptEncoding.join(',') : (rawAcceptEncoding ?? '')
      ).toLowerCase()
      const normalizedMethod = method.toUpperCase()
      const status = response.statusCode ?? 502
      const compressible =
        !response.headers['content-encoding'] &&
        headers.range === undefined &&
        (status === 304 ||
          gzipFor(
            { headers: { 'accept-encoding': normalizedAcceptEncoding } } as IncomingMessage,
            String(response.headers['content-type'] ?? ''),
          ))
      if (compressible && (status === 304 || normalizedMethod === 'HEAD')) {
        outgoing.vary = 'accept-encoding'
      }
      const shouldGzip =
        compressible &&
        status !== 204 &&
        status !== 304 &&
        normalizedMethod !== 'HEAD' &&
        response.headers['content-length'] !== '0'
      if (shouldGzip) {
        delete outgoing['content-length']
        outgoing['content-encoding'] = 'gzip'
        outgoing.vary = 'accept-encoding'
      }
      if (this.io.send({ t: 'http.response', id, status, headers: outgoing }) === false) {
        call.finished = true
        this.detachDrain(call)
        this.calls.delete(id)
        response.destroy()
        call.request.destroy()
        this.io.send({
          t: 'http.error',
          id,
          code: 'RESPONSE_HEADERS_TOO_LARGE',
          message: '上游响应头过大，无法通过隧道发送。',
        })
        return
      }
      if (shouldGzip) {
        const gzip = createGzip({ level: constants.Z_BEST_SPEED, flush: constants.Z_SYNC_FLUSH })
        call.gzip = gzip
        gzip.on('data', (chunk: Buffer) => {
          if (call.finished) return
          for (const part of splitTunnelPayload(chunk)) this.io.send({ t: 'http.chunk', id }, part)
          if (call.paused) return
          if (this.io.outboundBuffered() > TUNNEL_BACKPRESSURE_HIGH_WATER) {
            call.paused = true
            gzip.pause()
            this.io.armDrain()
          }
        })
        gzip.on('end', () => {
          if (call.finished) return
          call.finished = true
          this.detachDrain(call)
          this.calls.delete(id)
          this.io.send({ t: 'http.end', id })
        })
        gzip.on('error', () => {
          response.destroy()
          fail()
        })
        response.on('error', () => {
          response.destroy()
          fail()
        })
        response.on('close', () => {
          if (!response.complete && !call.finished) fail()
        })
        response.pipe(gzip)
        return
      }
      response.on('data', (chunk: Buffer) => {
        if (call.finished) return
        // Streamed, never buffered: an SSE response must reach the phone chunk by chunk.
        for (const part of splitTunnelPayload(chunk)) this.io.send({ t: 'http.chunk', id }, part)
        if (call.paused) return
        if (this.io.outboundBuffered() > TUNNEL_BACKPRESSURE_HIGH_WATER) {
          call.paused = true
          response.pause()
          this.io.armDrain()
        }
      })
      response.on('end', () => {
        if (call.finished) return
        call.finished = true
        this.detachDrain(call)
        this.calls.delete(id)
        this.io.send({ t: 'http.end', id })
      })
      response.on('error', () => {
        response.destroy()
        fail()
      })
      response.on('close', () => {
        if (!response.complete && !call.finished) fail()
      })
    })
    request.on('close', () => {
      // The upstream connection can close before the response stream ends; the error path reports it.
      if (call.finished) return
      if (!call.response) fail()
    })
  }

  write(id: string, payload: Uint8Array): void {
    const call = this.calls.get(id)
    if (!call || call.finished || payload.length === 0) return
    if (call.request.writableLength + payload.length > MAX_REQUEST_QUEUE) {
      this.abortTooLarge(id, call)
      return
    }
    call.request.write(payload)
    if (call.requestPaused || call.request.writableLength <= REQUEST_QUEUE_HIGH_WATER) return
    call.requestPaused = true
    const onDrain = (): void => {
      call.request.removeListener('drain', onDrain)
      call.request.removeListener('finish', onDrain)
      call.drainListener = undefined
      if (call.finished || !call.requestPaused) return
      call.requestPaused = false
      this.io.send({ t: 'http.request.resume', id })
    }
    call.drainListener = onDrain
    call.request.once('drain', onDrain)
    // A relay that already sent body.end has ended the request; it still needs the resume signal
    // (and 'finish' is the only event Node emits once that remaining queue flushes).
    call.request.once('finish', onDrain)
    this.io.send({ t: 'http.request.pause', id })
  }

  /** Node asked the Host to pause reading this upstream response while the device link is congested. */
  pauseResponse(id: string): void {
    const call = this.calls.get(id)
    if (!call || call.finished) return
    call.flowPaused = true
    ;(call.gzip ?? call.response)?.pause()
  }

  resumeResponse(id: string): void {
    const call = this.calls.get(id)
    if (!call || call.finished) return
    call.flowPaused = false
    if (!call.paused) (call.gzip ?? call.response)?.resume()
  }

  end(id: string): void {
    const call = this.calls.get(id)
    if (!call || call.finished) return
    call.request.end()
  }

  cancel(id: string): void {
    const call = this.calls.get(id)
    if (!call) return
    call.finished = true
    this.detachDrain(call)
    this.calls.delete(id)
    call.gzip?.destroy()
    call.response?.destroy()
    call.request.destroy()
  }

  resume(): void {
    for (const call of this.calls.values()) {
      if (!call.paused) continue
      call.paused = false
      if (!call.flowPaused) (call.gzip ?? call.response)?.resume()
    }
  }

  failAll(): void {
    for (const [id, call] of this.calls) {
      call.finished = true
      this.detachDrain(call)
      this.calls.delete(id)
      call.gzip?.destroy()
      call.response?.destroy()
      call.request.destroy()
    }
  }

  private detachDrain(call: HttpCall): void {
    if (!call.drainListener) return
    call.request.removeListener('drain', call.drainListener)
    call.request.removeListener('finish', call.drainListener)
    call.drainListener = undefined
    call.requestPaused = false
  }

  private abortTooLarge(id: string, call: HttpCall): void {
    call.finished = true
    this.detachDrain(call)
    this.calls.delete(id)
    call.gzip?.destroy()
    call.response?.destroy()
    call.request.destroy()
    this.io.send({ t: 'http.error', id, code: 'REQUEST_TOO_LARGE', message: '上传缓冲区已满，请求已取消。' })
  }
}
