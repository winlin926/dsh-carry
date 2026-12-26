import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ChannelSocket, DirectUnsentError, LineSelector, remoteDirect } from '../src/boot-direct.js'
import { assertSocketSendCapacity } from '../src/boot/channel-socket.js'
import { createDirectControl, createRoutedFetch } from '../src/boot/direct-transport.js'
import { UPSTREAM_WIFI_MEMORY_TTL_MS, createLocalRouteMemory } from '../src/boot/route-cache.js'
import { DIRECT_PROTOCOL } from '../src/direct/protocol.js'
import { prioritizeAnswerCandidates } from '../src/direct/peer.js'
import { createRemoteRuntime } from '../src/remote-runtime.js'

/** One fake DataChannel: what the page sends, and a way to hand frames back. */
function fakePeer() {
  const sent: Array<{ t: number; id: string; payload: Uint8Array }> = []
  const events = new EventTarget()
  const channel = {
    readyState: 'connecting' as string,
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    drain() {
      this.bufferedAmount = 0
      events.dispatchEvent(new Event('bufferedamountlow'))
    },
    onmessage: null as ((event: { data: ArrayBuffer }) => void) | null,
    onopen: null as (() => void) | null,
    onclose: null as (() => void) | null,
    send(data: Uint8Array) {
      this.bufferedAmount += data.byteLength
      sent.push({ t: data[0]!, id: '', payload: data })
    },
    close() {
      this.readyState = 'closed'
    },
  }
  const peers: Peer[] = []
  class Peer {
    iceGatheringState = 'complete'
    connectionState = 'connected'
    iceConnectionState = 'connected'
    onconnectionstatechange: (() => void) | null = null
    oniceconnectionstatechange: (() => void) | null = null
    localDescription: { sdp: string } | null = null
    constructor() {
      peers.push(this)
    }
    createDataChannel() {
      return channel
    }
    addEventListener() {}
    removeEventListener() {}
    async createOffer() {
      return { type: 'offer', sdp: 'v=0' }
    }
    async setLocalDescription() {
      this.localDescription = { sdp: 'v=0\r\n' }
    }
    async setRemoteDescription() {}
    close() {}
  }
  ;(globalThis as Record<string, unknown>).RTCPeerConnection = Peer as never
  return { channel, sent, peers, Peer }
}

const TYPES = [
  'open',
  'body',
  'end',
  'result',
  'chunk',
  'done',
  'fail',
  'cancel',
  'ws.open',
  'ws.ack',
  'ws.text',
  'ws.bin',
  'ws.cont',
  'ws.close',
  'ping',
  'pong',
  'hello',
  'pause',
  'resume',
]
const encode = (t: string, id: string, payload: Uint8Array) => {
  const out = new Uint8Array(3 + id.length + payload.length)
  out[0] = TYPES.indexOf(t) + 1
  out[1] = id.length >> 8
  out[2] = id.length & 0xff
  for (let i = 0; i < id.length; i++) out[3 + i] = id.charCodeAt(i)
  out.set(payload, 3 + id.length)
  return out
}
const control = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const readId = (bytes: Uint8Array) => {
  const length = (bytes[1]! << 8) | bytes[2]!
  let id = ''
  for (let i = 0; i < length; i++) id += String.fromCharCode(bytes[3 + i]!)
  return id
}
const readType = (bytes: Uint8Array) => TYPES[bytes[0]! - 1]!

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const healthy = () => new Response(null, { status: 204 })

async function connectedPhone() {
  const { channel, sent } = fakePeer()
  const get = vi.fn(async () => healthy())
  const link = remoteDirect({
    signalPath: '/rc/direct/signal',
    baseUrl: () => 'https://phone.test/',
    preference: () => 'public',
    fetch: async (_input, init) => (init?.method === 'POST' ? Response.json({ sessionId: 's', sdp: 'v=0' }) : get()),
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
  })
  const frames = (type: string) => sent.map(({ payload }) => payload).filter((bytes) => readType(bytes) === type)
  const receive = (type: string, id: string, data = new Uint8Array()) =>
    channel.onmessage?.({ data: encode(type, id, data).buffer as ArrayBuffer })
  await link.start()
  channel.readyState = 'open'
  channel.onopen?.()
  receive('pong', readId(frames('ping')[0]!))
  await link.probe()
  return { channel, link, get, frames, receive }
}

describe('phone direct client', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).RTCPeerConnection
  })

  it('opens only after a probe answers, then carries a whole request over the channel', async () => {
    const peer = fakePeer()
    const created = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'http://127.0.0.1:18443/',
      preference: () => 'lan',
      fetch: async (_input, init) =>
        init?.method === 'GET'
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify({ sessionId: 's-1', sdp: 'v=0' }), { status: 200 }),
      setTimeout: (fn, ms) => setTimeout(fn, ms) as never,
      clearTimeout: (handle) => clearTimeout(handle),
      setInterval: () => 0 as never,
      clearInterval: () => {},
    })
    await created.start()
    expect(created.ready).toBe(false)
    peer.channel.readyState = 'open'
    peer.channel.onopen?.()
    // Answer the first probe right away: a fast direct line is preferred over the upstream entry.
    peer.channel.onmessage?.({
      data: encode(
        'pong',
        readId(peer.sent.find((frame) => readType(frame.payload) === 'ping')!.payload),
        new Uint8Array(),
      ).buffer as ArrayBuffer,
    })
    await settle()
    const hello = peer.sent.find((frame) => readType(frame.payload) === 'hello')
    expect(hello).toBeDefined()
    expect(created.ready).toBe(true)
    expect(created.line).toBe('direct')
    const pending = created.fetch('/api/hello?x=1', { method: 'POST', body: 'body-bytes' })
    await settle()
    const open = peer.sent.find((frame) => readType(frame.payload) === 'open')!
    expect(readId(open.payload)).toBeTruthy()
    const requestId = readId(open.payload)
    peer.channel.onmessage?.({
      data: encode('result', requestId, control({ status: 200, headers: { 'content-type': 'text/plain' } }))
        .buffer as ArrayBuffer,
    })
    peer.channel.onmessage?.({
      data: encode('chunk', requestId, new TextEncoder().encode('hello ')).buffer as ArrayBuffer,
    })
    peer.channel.onmessage?.({
      data: encode('chunk', requestId, new TextEncoder().encode('world')).buffer as ArrayBuffer,
    })
    peer.channel.onmessage?.({ data: encode('done', requestId, new Uint8Array()).buffer as ArrayBuffer })
    const response = await pending
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('hello world')
  })

  it('goes back to the upstream line when the channel closes', async () => {
    const peer = fakePeer()
    const created = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'http://127.0.0.1:18443/',
      preference: () => 'lan',
      fetch: async (_input, init) =>
        init?.method === 'GET'
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify({ sessionId: 's', sdp: 'v=0' }), { status: 200 }),
      setTimeout: (fn, ms) => setTimeout(fn, ms) as never,
      clearTimeout: (handle) => clearTimeout(handle),
      setInterval: () => 0 as never,
      clearInterval: () => {},
    })
    await created.start()
    peer.channel.readyState = 'open'
    peer.channel.onopen?.()
    peer.channel.onmessage?.({
      data: encode(
        'pong',
        readId(peer.sent.find((frame) => readType(frame.payload) === 'ping')!.payload),
        new Uint8Array(),
      ).buffer as ArrayBuffer,
    })
    expect(created.line).toBe('direct')
    peer.channel.onclose?.()
    expect(created.ready).toBe(false)
    expect(created.line).toBe('upstream')
    created.stop()
  })

  it('keeps a slow public probe alive for ten seconds before treating it as a failure', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://phone.test/',
      preference: () => 'public',
      fetch: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal ?? undefined
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        }),
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval() {},
    })
    try {
      const pending = link.probe()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(7_999)
      expect(signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(signal?.aborted).toBe(true)
      await pending
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('never holds writes behind a stale probe and joins one background refresh', async () => {
    vi.useFakeTimers()
    const { get, link } = await connectedPhone()
    try {
      const baseline = get.mock.calls.length
      const started = Date.now()
      vi.setSystemTime(started + 5_001)
      const fresh = Promise.withResolvers<Response>()
      get.mockImplementationOnce(() => fresh.promise)
      // The first write starts the background probe, but every write returns immediately upstream.
      const writes = [link.preferDirectForWrite(), link.preferDirectForWrite(), link.preferDirectForWrite()]
      expect(await Promise.all(writes)).toEqual([false, false, false])
      expect(get).toHaveBeenCalledTimes(baseline + 1)
      fresh.resolve(healthy())
      await vi.advanceTimersByTimeAsync(0)
      expect(await link.preferDirectForWrite()).toBe(false)
      expect(get).toHaveBeenCalledTimes(baseline + 1)
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('ignores late old-network results and routes the next write directly after a failed background probe', async () => {
    vi.useFakeTimers()
    const { get, link } = await connectedPhone()
    try {
      link.invalidateUpstream()
      const baseline = get.mock.calls.length
      const old = Promise.withResolvers<Response>(),
        current = Promise.withResolvers<Response>()
      get.mockImplementationOnce(() => old.promise).mockImplementationOnce(() => current.promise)
      const oldProbe = link.probe()
      link.invalidateUpstream()
      const currentProbe = link.probe()
      old.resolve(healthy())
      await vi.advanceTimersByTimeAsync(0)
      const joined = link.probe()
      expect(get).toHaveBeenCalledTimes(baseline + 2)
      current.resolve(healthy())
      await Promise.all([oldProbe, currentProbe, joined])
      expect(await link.preferDirectForWrite()).toBe(false)

      link.invalidateUpstream()
      const failing = Promise.withResolvers<Response>()
      get.mockImplementationOnce(() => failing.promise)
      // This write uses upstream immediately; its background probe discovers upstream failure.
      expect(await link.preferDirectForWrite()).toBe(false)
      expect(get).toHaveBeenCalledTimes(baseline + 3)
      failing.resolve(new Response(null, { status: 503 }))
      await vi.advanceTimersByTimeAsync(0)
      expect(await link.preferDirectForWrite()).toBe(true)
      expect(get).toHaveBeenCalledTimes(baseline + 3)

      get.mockResolvedValueOnce(healthy())
      await link.probe()
      expect(await link.preferDirectForWrite()).toBe(false)
      link.invalidateUpstream()
      get.mockResolvedValueOnce(Response.json({ code: 'unpaired' }, { status: 403 }))
      expect(await link.preferDirectForWrite()).toBe(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(link.ready).toBe(false)
      expect(get).toHaveBeenCalledTimes(baseline + 5)
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('streams the upload within the channel budget and renews the deadline while it makes progress', async () => {
    vi.useFakeTimers()
    const { link, channel, frames, receive } = await connectedPhone()
    const arrayBuffer = vi.spyOn(Request.prototype, 'arrayBuffer').mockRejectedValue(new Error('whole body read'))
    try {
      const bytes = Uint8Array.from({ length: 384 * 1024 }, (_, i) => i % 251)
      const pending = link.fetch('/upload', { method: 'POST', body: bytes })
      await vi.advanceTimersByTimeAsync(0)
      const id = readId(frames('open')[0]!)
      expect(channel.bufferedAmountLowThreshold).toBe(32 * 1024)
      expect(frames('body').length).toBeGreaterThan(0)
      expect(frames('end')).toHaveLength(0)
      receive('ping', 'chat-alive')
      expect(readId(frames('pong').at(-1)!)).toBe('chat-alive')
      for (let i = 0; i < 8 && !frames('end').length; i++) {
        expect(channel.bufferedAmount).toBeLessThanOrEqual(128 * 1024)
        await vi.advanceTimersByTimeAsync(70_000)
        channel.drain()
        await vi.advanceTimersByTimeAsync(0)
      }
      expect(frames('end')).toHaveLength(1)
      expect(frames('open')).toHaveLength(1)
      const parts = frames('body').map((frame) => frame.subarray(3 + id.length))
      expect(Math.max(...parts.map((part) => part.length))).toBe(16 * 1024)
      expect(Buffer.concat(parts).equals(bytes)).toBe(true)
      expect(arrayBuffer).not.toHaveBeenCalled()
      receive('result', id, control({ status: 204 }))
      receive('done', id)
      expect((await pending).status).toBe(204)
    } finally {
      arrayBuffer.mockRestore()
      link.stop()
      vi.useRealTimers()
    }
  })

  it.each(['abort', 'response', 'disconnect'] as const)(
    'cleans up a paused upload on %s, ignoring late drains',
    async (kind) => {
      vi.useFakeTimers()
      const { link, channel, frames, receive } = await connectedPhone()
      try {
        const abort = new AbortController(),
          cancel = vi.fn()
        const body = new ReadableStream({
          start(c) {
            c.enqueue(new Uint8Array(256 * 1024))
          },
          cancel,
        })
        const result = link.fetch('/upload', {
          method: 'POST',
          body,
          duplex: 'half',
          signal: abort.signal,
        } as RequestInit)
        await vi.advanceTimersByTimeAsync(0)
        const id = readId(frames('open')[0]!)
        const before = frames('body').length
        expect(before).toBeGreaterThan(0)
        if (kind === 'abort') {
          abort.abort()
          await expect(result).rejects.toMatchObject({ name: 'AbortError' })
          receive('result', id, control({ status: 202 }))
          receive('done', id)
          expect(frames('cancel').map(readId)).toEqual([id])
        } else if (kind === 'response') {
          receive('result', id, control({ status: 413 }))
          receive('chunk', id, new TextEncoder().encode('too large'))
          receive('done', id)
          const response = await result
          expect(response.status).toBe(413)
          expect(await response.text()).toBe('too large')
          expect(frames('cancel')).toHaveLength(0)
        } else {
          channel.onclose?.()
          await expect(result).rejects.toThrow('直连通道已断开')
        }
        channel.drain()
        await vi.advanceTimersByTimeAsync(0)
        expect(frames('body')).toHaveLength(before)
        expect(cancel).toHaveBeenCalledOnce()
        expect(body.locked).toBe(false)
        if (kind !== 'disconnect') {
          const next = link.fetch('/other')
          const otherId = readId(frames('open').at(-1)!)
          receive('result', otherId, control({ status: 204 }))
          receive('done', otherId)
          expect((await next).status).toBe(204)
        }
      } finally {
        link.stop()
        vi.useRealTimers()
      }
    },
  )

  it('streams files when Gecko hides Request.body without buffering the entire request', async () => {
    const { link, frames, receive } = await connectedPhone()
    const hidden = vi.spyOn(Request.prototype, 'body', 'get').mockReturnValue(null)
    const buffer = vi.spyOn(Request.prototype, 'arrayBuffer')
    try {
      const response = link.fetch('/upload', { method: 'POST', body: new Blob(['one', 'two']) })
      await settle()
      expect(buffer).not.toHaveBeenCalled()
      const id = readId(frames('open')[0]!)
      expect(Buffer.concat(frames('body').map((frame) => frame.subarray(3 + id.length))).toString()).toBe('onetwo')
      receive('result', id, control({ status: 204 }))
      receive('done', id)
      expect((await response).status).toBe(204)
    } finally {
      hidden.mockRestore()
      buffer.mockRestore()
      link.stop()
    }
  })

  it('buffers whole request bodies when request streams are hidden and accepts a genuine empty POST', async () => {
    const { link, frames, receive } = await connectedPhone()
    try {
      const hidesBodies = vi.spyOn(Request.prototype, 'body', 'get').mockReturnValue(null)
      try {
        const first = link.fetch('/upload', { method: 'POST', body: 'text' })
        await settle()
        const firstId = readId(frames('open')[0]!)
        const firstBody = frames('body')
          .filter((frame) => readId(frame) === firstId)
          .map((frame) => frame.subarray(3 + firstId.length))
        expect(Buffer.concat(firstBody).toString()).toBe('text')
        expect(frames('end')).toHaveLength(1)
        receive('result', firstId, control({ status: 204 }))
        receive('done', firstId)
        expect((await first).status).toBe(204)

        const second = link.fetch(new Request('https://phone.test/upload', { method: 'POST', body: 'cloned' }))
        await settle()
        const secondId = readId(frames('open')[1]!)
        const secondBody = frames('body')
          .filter((frame) => readId(frame) === secondId)
          .map((frame) => frame.subarray(3 + secondId.length))
        expect(Buffer.concat(secondBody).toString()).toBe('cloned')
        expect(frames('end')).toHaveLength(2)
        receive('result', secondId, control({ status: 204 }))
        receive('done', secondId)
        expect((await second).status).toBe(204)
      } finally {
        hidesBodies.mockRestore()
      }
      const response = link.fetch(new Request('https://phone.test/empty', { method: 'POST' }))
      await settle()
      const id = readId(frames('open')[2]!)
      receive('result', id, control({ status: 204 }))
      receive('done', id)
      expect((await response).status).toBe(204)
      expect(frames('end')).toHaveLength(3)
      expect(frames('body').filter((frame) => readId(frame) === id)).toHaveLength(0)
    } finally {
      link.stop()
    }
  })

  it('times out idle file responses from legacy Hosts, but lets a silent event stream stay open', async () => {
    vi.useFakeTimers()
    const { link, frames, receive } = await connectedPhone()
    try {
      const file = link.fetch('/file'),
        events = link.fetch('/events')
      const [a, b] = frames('open').map(readId)
      receive('result', a!, control({ status: 200 }))
      receive('result', b!, control({ status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } }))
      const fileError = expect((await file).text()).rejects.toThrow('直连请求超时')
      await vi.advanceTimersByTimeAsync(110_000)
      receive('chunk', a!, new Uint8Array([1]))
      await vi.advanceTimersByTimeAsync(119_999)
      expect(frames('cancel')).toHaveLength(0)
      receive('chunk', a!) // empty frames must not prolong a stalled transfer
      await vi.advanceTimersByTimeAsync(1)
      await fileError
      expect(frames('cancel').map(readId)).toEqual([a])
      receive('chunk', b!, new TextEncoder().encode('data: awake\n\n'))
      receive('done', b!)
      expect(await (await events).text()).toBe('data: awake\n\n')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('keeps public preference through one bad probe, fails over, and waits before returning', async () => {
    vi.useFakeTimers()
    const peer = fakePeer()
    let available = true
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'public',
      fetch: async (_input, init) =>
        init?.method === 'POST'
          ? Response.json({ sessionId: 's', sdp: 'v=0' })
          : new Response(null, { status: available ? 204 : 503 }),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    const answer = () => {
      const ping = peer.sent.findLast((frame) => readType(frame.payload) === 'ping')!
      peer.channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
    }
    try {
      await link.start()
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      answer()
      await link.probe()
      expect(link.line).toBe('upstream')
      available = false
      await link.probe()
      expect(link.line).toBe('upstream')
      await link.probe()
      expect(link.line).toBe('upstream')
      await link.probe()
      expect(link.line).toBe('direct')
      available = true
      await link.probe()
      expect(link.line).toBe('direct')
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(5000)
        answer()
      }
      expect(link.line).toBe('upstream')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })
})

describe('foreground resume & transport edge cases', () => {
  it('immediately resets to upstream on connectionstatechange failed and closes ChannelSocket when send throws', async () => {
    const { channel, sent, peers } = fakePeer()
    let probeCalls = 0
    const link = remoteDirect({
      signalPath: '/rc/direct',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      fetch: async (_input, init) => {
        if (init?.method === 'POST') return Response.json({ sessionId: 's-fast', sdp: 'v=0' })
        probeCalls++
        return healthy()
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.start()
      // checkLines() must still probe upstream even before the DataChannel opens.
      const beforeCheck = probeCalls
      link.checkLines()
      await settle()
      expect(probeCalls).toBeGreaterThan(beforeCheck)

      channel.readyState = 'open'
      channel.onopen?.()
      const ping = sent.find((frame) => readType(frame.payload) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer })
      await settle()
      expect(link.line).toBe('direct')

      // Open a ChannelSocket, then break channel.send() so ws.close throws -> socket must still emit close immediately.
      const sock = link.socket('wss://example.test/api/remote.mux')
      const openFrame = sent.find((frame) => readType(frame.payload) === 'ws.open')!
      channel.onmessage?.({ data: encode('ws.ack', readId(openFrame.payload), control({ ok: true })).buffer })
      expect(sock.readyState).toBe(1)

      let closedCode = 0
      sock.addEventListener('close', (ev) => {
        closedCode = (ev as CloseEvent).code
      })
      const origSend = channel.send
      channel.send = () => {
        throw new Error('channel closed')
      }
      sock.close(1000, 'bye')
      expect(sock.readyState).toBe(3)
      expect(closedCode).toBe(1006)
      channel.send = origSend

      // Trigger connectionstatechange -> failed: must switch back to upstream immediately without waiting for ping timeout.
      const peer = peers[peers.length - 1]!
      peer.connectionState = 'failed'
      peer.onconnectionstatechange?.()
      expect(link.line).toBe('upstream')
      expect(link.ready).toBe(false)
    } finally {
      link.stop()
    }
  })

  it('RemoteEventSource resumes immediately on foreground visibilitychange and ignores malformed JSON frames', async () => {
    vi.useFakeTimers()
    const docTarget = new EventTarget()
    const winTarget = new EventTarget()
    let hidden = false
    const sockets: Array<{
      url: string
      onmessage: ((ev: { data: string }) => void) | null
      onerror: (() => void) | null
      onclose: (() => void) | null
      close: () => void
    }> = []

    class FakeWs {
      onmessage: ((ev: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      onclose: (() => void) | null = null
      constructor(readonly url: URL | string) {
        sockets.push({
          url: String(url),
          get onmessage() {
            return self.onmessage
          },
          set onmessage(fn) {
            self.onmessage = fn
          },
          get onerror() {
            return self.onerror
          },
          set onerror(fn) {
            self.onerror = fn
          },
          get onclose() {
            return self.onclose
          },
          set onclose(fn) {
            self.onclose = fn
          },
          close: () => this.close(),
        })
        const self = this
      }
      addEventListener() {}
      close() {}
    }

    const prevDoc = globalThis.document
    const prevWin = globalThis.window
    const prevLoc = globalThis.location
    try {
      ;(globalThis as any).document = {
        get hidden() {
          return hidden
        },
        addEventListener: docTarget.addEventListener.bind(docTarget),
        removeEventListener: docTarget.removeEventListener.bind(docTarget),
      }
      ;(globalThis as any).window = {
        WebSocket: FakeWs,
        isSecureContext: false,
        addEventListener: winTarget.addEventListener.bind(winTarget),
        removeEventListener: winTarget.removeEventListener.bind(winTarget),
      }
      ;(globalThis as any).location = new URL('https://example.test/')

      const globals: Record<string, any> = { EventSource: class {} }
      createDirectControl({
        globals,
        context: null,
        originalFetch: async () => new Response('ok'),
        runtime: createRemoteRuntime(),
        onMuxLost: () => {},
      })

      const es = new globals.EventSource('/api/events')
      expect(sockets).toHaveLength(1)

      // Malformed JSON frame must be ignored without throwing.
      expect(() => sockets[0]!.onmessage?.({ data: '{broken-json' })).not.toThrow()

      // Simulate disconnect while in background -> enters backoff timer (3000ms).
      hidden = true
      sockets[0]!.onclose?.()
      expect(sockets).toHaveLength(1)

      // Returning to foreground clears backoff timer and reconnects immediately (without advancing 3000ms).
      hidden = false
      docTarget.dispatchEvent(new Event('visibilitychange'))
      expect(sockets).toHaveLength(2)

      es.close()
    } finally {
      ;(globalThis as any).document = prevDoc
      ;(globalThis as any).window = prevWin
      ;(globalThis as any).location = prevLoc
      vi.useRealTimers()
    }
  })
})

describe('manual line preference switching', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).RTCPeerConnection
  })

  it('switches immediately from direct to upstream on manual public preference when upstream is healthy, and preserves 10s debounce for later auto-recovery', async () => {
    vi.useFakeTimers()
    const peer = fakePeer()
    let serverPref: 'lan' | 'public' = 'lan'
    let upstreamAvailable = true
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      fetch: async (_input, init) =>
        init?.method === 'POST'
          ? Response.json({ sessionId: 's', sdp: 'v=0' })
          : upstreamAvailable
            ? new Response(null, { status: 204, headers: { 'x-dsh-line-preference': serverPref } })
            : new Response(null, { status: 503 }),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    const answer = () => {
      const ping = peer.sent.findLast((frame) => readType(frame.payload) === 'ping')!
      peer.channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
    }
    try {
      await link.start()
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      answer()
      await link.probe()
      expect(link.line).toBe('direct')

      // Manual switch lan -> public while upstream is healthy: takes effect immediately without 30s wait.
      serverPref = 'public'
      await link.probe()
      expect(link.line).toBe('upstream')

      // Subsequent automatic network failover (not a manual switch) still requires the 10s debounce to return.
      upstreamAvailable = false
      await link.probe()
      await link.probe()
      await link.probe()
      expect(link.line).toBe('direct')
      upstreamAvailable = true
      await link.probe()
      expect(link.line).toBe('direct')
      await vi.advanceTimersByTimeAsync(5_000)
      answer()
      expect(link.line).toBe('direct')
      await vi.advanceTimersByTimeAsync(5_000)
      answer()
      expect(link.line).toBe('upstream')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('honours a manual public preference even when the upstream is slow but answers', async () => {
    vi.useFakeTimers()
    const peer = fakePeer()
    let serverPref: 'lan' | 'public' = 'lan'
    let slowUpstream = false
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      fetch: async (_input, init) => {
        if (init?.method === 'POST') return Response.json({ sessionId: 's', sdp: 'v=0' })
        if (slowUpstream) vi.setSystemTime(Date.now() + 1_600)
        return new Response(null, { status: 204, headers: { 'x-dsh-line-preference': serverPref } })
      },
      setTimeout,
      clearTimeout,
      setInterval: () => 0 as never,
      clearInterval: () => {},
    })
    const answer = () => {
      const ping = peer.sent.findLast((frame) => readType(frame.payload) === 'ping')!
      peer.channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
    }
    try {
      await link.start()
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      answer()
      await link.probe()
      expect(link.line).toBe('direct')

      // Preference changes to public while upstream takes 1.6s: the response is still healthy, so switch.
      serverPref = 'public'
      slowUpstream = true
      await link.probe()
      expect(link.line).toBe('upstream')

      // A fast confirmation stays on the preferred line.
      slowUpstream = false
      await link.probe()
      expect(link.line).toBe('upstream')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('switches immediately from upstream to direct on manual lan preference when direct is ready, and stays on upstream while direct is not ready', async () => {
    vi.useFakeTimers()
    const peer = fakePeer()
    let serverPref: 'lan' | 'public' = 'public'
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'public',
      fetch: async (_input, init) =>
        init?.method === 'POST'
          ? Response.json({ sessionId: 's', sdp: 'v=0' })
          : new Response(null, { status: 204, headers: { 'x-dsh-line-preference': serverPref } }),
      setTimeout,
      clearTimeout,
      setInterval: () => 0 as never,
      clearInterval: () => {},
    })
    const answer = () => {
      const ping = peer.sent.findLast((frame) => readType(frame.payload) === 'ping')!
      peer.channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
    }
    try {
      await link.start()
      await link.probe()
      expect(link.ready).toBe(false)
      expect(link.line).toBe('upstream')

      // Manual switch public -> lan while direct is not ready yet: stay on upstream as fallback.
      serverPref = 'lan'
      await link.probe()
      expect(link.line).toBe('upstream')

      // Once direct channel opens and answers pong, switch immediately to direct.
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      answer()
      await link.probe()
      expect(link.ready).toBe(true)
      expect(link.line).toBe('direct')

      // Switch back to public, then back to lan while direct is already ready & healthy: immediate switch.
      serverPref = 'public'
      await link.probe()
      expect(link.line).toBe('upstream')

      serverPref = 'lan'
      await link.probe()
      expect(link.line).toBe('direct')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })
})

describe('ChannelSocket FIFO ordering & capacity pre-check', () => {
  it('preserves strict FIFO send order when send(Blob) is followed immediately by send(string) and send(Uint8Array)', async () => {
    const delivered: Array<{ kind: 'text' | 'bin'; value: string }> = []
    const decoder = new TextDecoder()
    const socket = new ChannelSocket(
      'wss://example.test/ws',
      (text) => delivered.push({ kind: 'text', value: text }),
      (bin) => delivered.push({ kind: 'bin', value: decoder.decode(bin) }),
      () => {},
    )
    socket.emitOpen('')

    const deferred = Promise.withResolvers<ArrayBuffer>()
    const slowBlob = new Blob(['first-blob'])
    vi.spyOn(slowBlob, 'arrayBuffer').mockReturnValueOnce(deferred.promise)

    socket.send(slowBlob)
    socket.send('second-text')
    socket.send(new TextEncoder().encode('third-bin'))

    // Nothing after the pending Blob may jump ahead before the Blob finishes reading.
    expect(delivered).toEqual([])

    deferred.resolve(new TextEncoder().encode('first-blob').buffer)
    await vi.waitFor(() => {
      expect(delivered).toHaveLength(3)
    })

    expect(delivered).toEqual([
      { kind: 'bin', value: 'first-blob' },
      { kind: 'text', value: 'second-text' },
      { kind: 'bin', value: 'third-bin' },
    ])
  })

  it('releases a failed Blob queue without letting later writes overtake it', async () => {
    const text = vi.fn()
    const socket = new ChannelSocket(
      'wss://example.test',
      text,
      () => {
        throw new Error('full')
      },
      vi.fn(),
    )
    socket.emitOpen('')
    const failed = vi.fn()
    socket.onerror = failed
    socket.send(new Blob(['abc']))
    socket.send('中文')
    expect(socket.bufferedAmount).toBe(9)
    await vi.waitFor(() => expect(socket.readyState).toBe(3))
    expect(failed).toHaveBeenCalledOnce()
    expect(text).not.toHaveBeenCalled()
    expect(socket.bufferedAmount).toBe(0)
  })

  it('rejects oversized or over-budget socket payloads before emitting any frames', () => {
    const almostFull = { readyState: 'open' as RTCDataChannelState, bufferedAmount: 16 * 1024 * 1024 - 16 }
    expect(() => assertSocketSendCapacity(almostFull, 's1', 64)).toThrow('直连发送队列已满')
    const empty = { readyState: 'open' as RTCDataChannelState, bufferedAmount: 0 }
    expect(() => assertSocketSendCapacity(empty, 's1', 64 * 1024 * 1024)).toThrow('直连消息超过大小限制')
    expect(() => assertSocketSendCapacity(empty, 's1', 1024)).not.toThrow()
  })
})

describe('LineSelector hysteresis state machine', () => {
  it('falls back after 3 real upstream failures, treats slow successes as healthy, and recovers after 10s', () => {
    const selector = new LineSelector('public')
    // Direct becomes ready, upstream is healthy -> stays on preferred public ('upstream').
    selector.recordDirectPong(1_000, 1_010)
    selector.recordUpstreamSuccess(1_000, 1_040)
    selector.markDirectConnected()
    expect(selector.select(1_040)).toEqual({ line: 'upstream', changed: false })

    // One or two upstream failures stay on upstream; the third fails over to direct.
    selector.recordUpstreamFailure()
    expect(selector.select(2_000)).toEqual({ line: 'upstream', changed: false })
    selector.recordUpstreamFailure()
    expect(selector.select(3_000)).toEqual({ line: 'upstream', changed: false })
    selector.recordUpstreamFailure()
    expect(selector.select(4_000)).toEqual({ line: 'direct', changed: true })

    // Upstream recovers at t=10_000: waits the 10s debounce before returning.
    selector.recordUpstreamSuccess(10_000, 10_030)
    expect(selector.select(19_999)).toEqual({ line: 'direct', changed: false })
    expect(selector.select(20_000)).toEqual({ line: 'upstream', changed: true })

    // A slow public link is still a healthy public link: 8s samples never force a switch away from it.
    selector.recordUpstreamSuccess(41_000, 42_600)
    expect(selector.select(42_600)).toEqual({ line: 'upstream', changed: false })
    selector.recordUpstreamSuccess(43_000, 50_600)
    selector.recordUpstreamSuccess(51_000, 58_600)
    expect(selector.isUpstreamHealthy).toBe(true)
    expect(selector.isUpstreamFresh(58_700)).toBe(true)
    expect(selector.select(58_700)).toEqual({ line: 'upstream', changed: false })
  })
})

describe('cellular ICE retry pause & wake', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).RTCPeerConnection
  })

  it('pauses background 30s ICE retries after 3 consecutive handshake timeouts while upstream is healthy, and wakes on reprobe', async () => {
    vi.useFakeTimers()
    const { peers } = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      fetch: async (_input, init) =>
        init?.method === 'POST'
          ? Response.json({ sessionId: 's-cell', sdp: 'v=0' })
          : new Response(null, { status: 204 }),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.probe()
      await link.start()
      expect(peers).toHaveLength(1)

      // 1st negotiation timeout (30s) -> schedules retry after 1s.
      await vi.advanceTimersByTimeAsync(30_000)
      expect(link.state().icePaused).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(peers).toHaveLength(2)

      // 2nd negotiation timeout (30s) -> schedules retry after 2s.
      await vi.advanceTimersByTimeAsync(30_000)
      expect(link.state().icePaused).toBe(false)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(peers).toHaveLength(3)

      // 3rd negotiation timeout (30s) while upstream is healthy -> pauses background ICE retries!
      await vi.advanceTimersByTimeAsync(30_000)
      expect(link.state().icePaused).toBe(true)

      // Even after 2 minutes of idle time, no further RTCPeerConnection attempts are spawned.
      await vi.advanceTimersByTimeAsync(120_000)
      expect(peers).toHaveLength(3)

      // checkLines() while paused probes upstream only and does not restart ICE.
      link.checkLines()
      await vi.advanceTimersByTimeAsync(0)
      expect(peers).toHaveLength(3)

      // reprobe() resets ICE failure counter and wakes direct handshake immediately.
      link.reprobe('lan')
      await vi.advanceTimersByTimeAsync(0)
      expect(link.state().icePaused).toBe(false)
      expect(peers).toHaveLength(4)
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })
})

describe('network-aware direct probing policy', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).RTCPeerConnection
  })

  const storage = () => {
    const values = new Map<string, string>()
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    }
  }

  it('skips direct ICE and signaling on cellular when direct was not previously proven', async () => {
    vi.useFakeTimers()
    const { peers } = fakePeer()
    const memory = createLocalRouteMemory(storage())
    let signalingPosts = 0
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ type: 'cellular', entry: 'public' }),
      routeMemory: memory,
      fetch: async (_input, init) => {
        if (init?.method === 'POST') {
          signalingPosts += 1
          return Response.json({ sessionId: 's-cell', sdp: 'v=0' })
        }
        return healthy()
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.start()
      expect(peers).toHaveLength(0)
      expect(signalingPosts).toBe(0)
      expect(link.state().icePaused).toBe(true)
      expect(link.state().fingerprint).toBe('cellular:public')
      await link.probe()
      expect(memory.read('cellular:public')?.line).toBe('upstream')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('allows remembered direct on cellular, skips remembered upstream on Wi-Fi, and manual reprobe bypasses memory', async () => {
    vi.useFakeTimers()
    const memory = createLocalRouteMemory(storage())
    memory.write('cellular:public', 'direct')
    const { peers } = fakePeer()
    const fetch = async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST' ? Response.json({ sessionId: 's', sdp: 'v=0' }) : healthy()
    const cell = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ type: 'cellular', entry: 'public' }),
      routeMemory: memory,
      fetch,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await cell.start()
      expect(peers).toHaveLength(1)
      cell.stop()

      memory.write('wifi:public', 'upstream')
      const wifi = remoteDirect({
        signalPath: '/rc/direct/signal',
        baseUrl: () => 'https://example.test/',
        preference: () => 'lan',
        network: () => ({ type: 'wifi', entry: 'public' }),
        routeMemory: memory,
        fetch,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
      })
      try {
        await wifi.start()
        expect(peers).toHaveLength(1)
        expect(wifi.state().icePaused).toBe(true)
        wifi.reprobe('lan')
        await vi.advanceTimersByTimeAsync(0)
        expect(peers).toHaveLength(2)
      } finally {
        wifi.stop()
      }
    } finally {
      cell.stop()
      vi.useRealTimers()
    }
  })

  it('falls back to direct on cellular when upstream fails, then remembers a proven direct line', async () => {
    vi.useFakeTimers()
    const memory = createLocalRouteMemory(storage())
    const { channel, sent, peers } = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ type: 'cellular', entry: 'public' }),
      routeMemory: memory,
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's', sdp: 'v=0' }) : new Response(null, { status: 503 }),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.start()
      expect(peers).toHaveLength(0)
      await link.probe()
      await vi.advanceTimersByTimeAsync(0)
      expect(peers).toHaveLength(1)
      channel.readyState = 'open'
      channel.onopen?.()
      const ping = sent.map(({ payload }) => payload).find((bytes) => readType(bytes) === 'ping')!
      channel.onmessage?.({
        data: encode('pong', readId(ping), new Uint8Array()).buffer as ArrayBuffer,
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')
      expect(memory.read('cellular:public')?.line).toBe('direct')
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('does not poison Wi-Fi route memory during active negotiation, on direct channel disconnect, or before 3 ICE failures', async () => {
    vi.useFakeTimers()
    const memory = createLocalRouteMemory(storage())
    const { channel, sent, peers } = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ type: 'wifi', entry: 'public' }),
      routeMemory: memory,
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's-wifi', sdp: 'v=0' }) : healthy(),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.start()
      expect(peers).toHaveLength(1)
      // Upstream probe answering while direct ICE is still negotiating must not record `upstream`.
      await link.probe()
      expect(memory.read('wifi:public')).toBeUndefined()

      // Once direct connects and later closes (e.g. screen lock), keep `direct` memory intact.
      channel.readyState = 'open'
      channel.onopen?.()
      const ping = sent.map(({ payload }) => payload).find((bytes) => readType(bytes) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(ping), new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')
      expect(memory.read('wifi:public')?.line).toBe('direct')

      channel.readyState = 'closed'
      channel.onclose?.()
      expect(memory.read('wifi:public')?.line).toBe('direct')
      expect(link.state().icePaused).toBe(false)
    } finally {
      link.stop()
    }

    // Separate Wi-Fi session: 1st and 2nd ICE timeouts retry; only the 3rd records `upstream`,
    // and reprobe('lan') clears the negative memory.
    const memory2 = createLocalRouteMemory(storage())
    const peer2 = fakePeer()
    const link2 = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ type: 'wifi', entry: 'public' }),
      routeMemory: memory2,
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's-wifi-2', sdp: 'v=0' }) : healthy(),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link2.probe()
      expect(memory2.read('wifi:public')).toBeUndefined()
      await link2.start()
      expect(peer2.peers).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(30_000)
      expect(link2.state().icePaused).toBe(false)
      expect(memory2.read('wifi:public')).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1_000)
      expect(peer2.peers).toHaveLength(2)

      await vi.advanceTimersByTimeAsync(30_000)
      expect(link2.state().icePaused).toBe(false)
      expect(memory2.read('wifi:public')).toBeUndefined()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(peer2.peers).toHaveLength(3)

      await vi.advanceTimersByTimeAsync(30_000)
      expect(link2.state().icePaused).toBe(true)
      expect(memory2.read('wifi:public')?.line).toBe('upstream')

      link2.reprobe('lan')
      await vi.advanceTimersByTimeAsync(0)
      expect(memory2.read('wifi:public')).toBeUndefined()
      expect(link2.state().icePaused).toBe(false)
      expect(peer2.peers).toHaveLength(4)
    } finally {
      link2.stop()
      vi.useRealTimers()
    }
  })

  it('prioritizes physical LAN ICE candidates and drops unreachable TUN/link-local addresses', () => {
    const sdp = [
      'v=0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=candidate:1 1 udp 2122317823 198.18.0.1 52115 typ host generation 0',
      'a=candidate:2 1 udp 2122317567 169.254.12.34 52116 typ host generation 0',
      'a=candidate:3 1 udp 2122317311 192.168.30.1 52117 typ host generation 0',
      'a=candidate:4 1 udp 2122317055 192.168.8.176 52118 typ host generation 0',
      'a=candidate:5 1 udp 2122316799 fdad:401c::1 52119 typ host generation 0',
      'a=end-of-candidates',
    ].join('\r\n')
    const result = prioritizeAnswerCandidates(sdp, ['192.168.8.176'])
    const candidates = result.split('\r\n').filter((line) => line.startsWith('a=candidate:'))
    expect(candidates).toEqual([
      'a=candidate:4 1 udp 2122317055 192.168.8.176 52118 typ host generation 0',
      'a=candidate:3 1 udp 2122317311 192.168.30.1 52117 typ host generation 0',
      'a=candidate:5 1 udp 2122316799 fdad:401c::1 52119 typ host generation 0',
    ])

    // Never strips all candidates when only a virtual/link-local candidate is present.
    const onlyTun = ['v=0', 'a=candidate:1 1 udp 2122317823 198.18.0.1 52115 typ host'].join('\r\n')
    expect(prioritizeAnswerCandidates(onlyTun, ['192.168.8.176'])).toBe(onlyTun)
  })
})

describe('phone direct flow control and protocol handshake', () => {
  const phone = () => {
    const peer = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://phone.test/',
      preference: () => 'lan',
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's', sdp: 'v=0' }) : healthy(),
      setTimeout: (fn, ms) => setTimeout(fn, ms) as never,
      clearTimeout: (handle) => clearTimeout(handle),
      setInterval: () => 0 as never,
      clearInterval() {},
    })
    return { peer, link }
  }

  it('pauses the Host when the response stream fills and resumes as the reader catches up', async () => {
    const { link, channel, frames, receive } = await connectedPhone()
    try {
      channel.bufferedAmount = 0
      const pending = link.fetch('/big')
      const id = readId(frames('open').at(-1)!)
      receive('result', id, control({ status: 200, headers: { 'content-type': 'application/octet-stream' } }))
      const response = await pending
      const reader = response.body!.getReader()
      const part = new Uint8Array(16 * 1024).fill(7)
      for (let index = 0; index < 17; index++) receive('chunk', id, part)
      expect(frames('pause').map(readId)).toEqual([id])
      receive('chunk', id, part)
      expect(frames('pause')).toHaveLength(1)

      const chunks: Uint8Array[] = []
      for (let index = 0; index < 3; index++) {
        const { value } = await reader.read()
        expect(value?.byteLength).toBe(part.byteLength)
        chunks.push(value!)
      }
      await settle()
      expect(frames('resume').map(readId)).toEqual([id])

      const tail = new Uint8Array([1, 2, 3])
      receive('chunk', id, tail)
      receive('done', id)
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        chunks.push(value!)
      }
      const body = Buffer.concat(chunks)
      expect(body.length).toBe(18 * part.byteLength + tail.byteLength)
      expect(body.subarray(0, 18 * part.byteLength).every((byte) => byte === 7)).toBe(true)
      expect([...body.subarray(body.length - 3)]).toEqual([1, 2, 3])
    } finally {
      link.stop()
    }
  })

  it('stops reconnecting with a user-visible error when the Host rejects the handshake', async () => {
    const peer = fakePeer()
    const states: Array<{ ready: boolean; line: string; reason?: string }> = []
    const tracked = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://phone.test/',
      preference: () => 'lan',
      onState: (state) => states.push(state),
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's', sdp: 'v=0' }) : healthy(),
      setTimeout: (fn, ms) => setTimeout(fn, ms) as never,
      clearTimeout: (handle) => clearTimeout(handle),
      setInterval: () => 0 as never,
      clearInterval() {},
    })
    try {
      await tracked.start()
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      const ping = peer.sent.find((frame) => readType(frame.payload) === 'ping')!
      peer.channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
      peer.channel.onmessage?.({
        data: encode(
          'fail',
          'hello',
          control({ code: 'PROTOCOL_VERSION', message: '直连协议版本不兼容，请刷新页面。' }),
        ).buffer as ArrayBuffer,
      })
      expect(tracked.line).toBe('upstream')
      expect(tracked.ready).toBe(false)
      expect(states.at(-1)?.reason).toContain('协议版本')
      const peers = peer.peers.length
      await tracked.start()
      expect(peer.peers.length).toBe(peers)
    } finally {
      tracked.stop()
    }
  })

  it('stops when the Host hello announces an incompatible protocol', async () => {
    const { peer, link } = phone()
    try {
      await link.start()
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      peer.channel.onmessage?.({
        data: encode('hello', 'hello', control({ protocol: DIRECT_PROTOCOL + 1 })).buffer as ArrayBuffer,
      })
      expect(link.line).toBe('upstream')
      expect(link.ready).toBe(false)
    } finally {
      link.stop()
    }
  })

  it('accepts a matching Host hello', async () => {
    const { peer, link } = phone()
    try {
      await link.start()
      peer.channel.readyState = 'open'
      peer.channel.onopen?.()
      peer.channel.onmessage?.({
        data: encode('hello', 'hello', control({ protocol: DIRECT_PROTOCOL })).buffer as ArrayBuffer,
      })
      expect(link.ready).toBe(true)
      expect(link.line).toBe('direct')
    } finally {
      link.stop()
    }
  })

  it('rejects a request when the Host answers with a fail frame', async () => {
    const { link, frames, receive } = await connectedPhone()
    try {
      const pending = link.fetch('/missing')
      const id = readId(frames('open').at(-1)!)
      receive('fail', id, control({ code: 'HEADERS_TOO_LARGE', message: '响应头过大，无法通过直连发送。' }))
      await expect(pending).rejects.toThrow('响应头过大')
    } finally {
      link.stop()
    }
  })

  it('backs off upstream probes 5s -> 15s -> 30s while direct is stable and resets on reprobe()', async () => {
    vi.useFakeTimers()
    const { channel, sent } = fakePeer()
    let upstreamCalls = 0
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://phone.test/',
      preference: () => 'lan',
      fetch: async (_input, init) => {
        if (init?.method === 'POST') return Response.json({ sessionId: 's', sdp: 'v=0' })
        upstreamCalls++
        return healthy()
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    const answerPing = () => {
      const ping = sent.map(({ payload }) => payload).findLast((bytes) => readType(bytes) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(ping), new Uint8Array()).buffer as ArrayBuffer })
    }
    try {
      await link.start()
      channel.readyState = 'open'
      channel.onopen?.()
      await vi.advanceTimersByTimeAsync(0)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')
      const baseline = upstreamCalls

      // 5s, 10s, 15s -> 3 probes (streaks 1, 2, 3); streak 3 sets next interval to 15s (next due at 30s).
      for (const expectedDelta of [1, 2, 3]) {
        await vi.advanceTimersByTimeAsync(5_000)
        answerPing()
        await vi.advanceTimersByTimeAsync(0)
        expect(upstreamCalls).toBe(baseline + expectedDelta)
      }

      // 20s and 25s skip upstream probe; 30s triggers probe #4 (streak 4 -> 30s interval, due at 60s).
      await vi.advanceTimersByTimeAsync(5_000)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(upstreamCalls).toBe(baseline + 3)

      await vi.advanceTimersByTimeAsync(5_000)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(upstreamCalls).toBe(baseline + 3)

      await vi.advanceTimersByTimeAsync(5_000)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(upstreamCalls).toBe(baseline + 4)

      // 35s..55s skip upstream probe; 60s triggers probe #5.
      for (let i = 0; i < 5; i++) {
        await vi.advanceTimersByTimeAsync(5_000)
        answerPing()
        await vi.advanceTimersByTimeAsync(0)
      }
      expect(upstreamCalls).toBe(baseline + 4)

      await vi.advanceTimersByTimeAsync(5_000)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(upstreamCalls).toBe(baseline + 5)

      // reprobe() resets backoff immediately back to 5s.
      link.reprobe()
      await vi.advanceTimersByTimeAsync(0)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(upstreamCalls).toBe(baseline + 6)

      await vi.advanceTimersByTimeAsync(5_000)
      answerPing()
      await vi.advanceTimersByTimeAsync(0)
      expect(upstreamCalls).toBe(baseline + 7)
    } finally {
      link.stop()
      vi.useRealTimers()
    }
  })

  it('opts into gzip on open when DecompressionStream exists and transparently decompresses result chunks', async () => {
    const { link, frames, receive } = await connectedPhone()
    try {
      const plain = 'hello gzipped direct transport! '.repeat(64)
      const compressed = gzipSync(Buffer.from(plain))
      const pending = link.fetch('/api/text')
      await settle()
      const openFrame = frames('open').at(-1)!
      const id = readId(openFrame)
      const openMeta = JSON.parse(new TextDecoder().decode(openFrame.subarray(3 + id.length)))
      expect(openMeta.gzip).toBe(true)

      receive('result', id, control({ status: 200, headers: { 'content-type': 'text/plain' }, gzip: true }))
      receive('chunk', id, new Uint8Array(compressed.subarray(0, 16)))
      receive('chunk', id, new Uint8Array(compressed.subarray(16)))
      receive('done', id)

      const response = await pending
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(plain)
    } finally {
      link.stop()
    }
  })
})

describe('network transition, stale peer teardown, icePaused TTL, and liveness vs RTT', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).RTCPeerConnection
    vi.useRealTimers()
  })

  const storage = () => {
    const values = new Map<string, string>()
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    }
  }

  it('falls back immediately on wifi -> cellular transition without VPN and pauses ICE', async () => {
    vi.useFakeTimers()
    const { channel, sent } = fakePeer()
    let hint = { physical: 'wifi', vpn: false, entry: 'public' as const }
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => hint,
      routeMemory: createLocalRouteMemory(storage()),
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's-wf', sdp: 'v=0' }) : healthy(),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.start()
      channel.readyState = 'open'
      channel.onopen?.()
      const ping = sent.find((f) => readType(f.payload) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')

      // Transition to cellular without VPN -> immediate fallback without waiting for ping timeouts.
      hint = { physical: 'cellular', vpn: false, entry: 'public' }
      link.checkLines(true)
      expect(link.line).toBe('upstream')
      expect(link.ready).toBe(false)
      expect(link.state().icePaused).toBe(true)
    } finally {
      link.stop()
    }
  })

  it('does not let >128 KiB upload backlog suppress ping or timeout after disconnect and retries immediately on first failure', async () => {
    vi.useFakeTimers()
    const { channel, sent, peers } = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ physical: 'wifi', vpn: false, entry: 'public' }),
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's-backlog', sdp: 'v=0' }) : healthy(),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.start()
      channel.readyState = 'open'
      channel.onopen?.()
      const initPing = sent.find((f) => readType(f.payload) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(initPing.payload), new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')

      // Simulate heavy upload backlog (>128 KiB) when ICE enters disconnected.
      channel.bufferedAmount = 256 * 1024
      const pingsBefore = sent.filter((f) => readType(f.payload) === 'ping').length
      const peer = peers.at(-1)!
      peer.iceConnectionState = 'disconnected'
      peer.oniceconnectionstatechange?.()

      // Urgent ping #1 sent immediately despite >128 KiB bufferedAmount.
      expect(sent.filter((f) => readType(f.payload) === 'ping').length).toBe(pingsBefore + 1)

      // After 800ms, 1st failure retries immediately (ping #2) instead of waiting for the 5s tick.
      await vi.advanceTimersByTimeAsync(800)
      expect(sent.filter((f) => readType(f.payload) === 'ping').length).toBe(pingsBefore + 2)
      expect(link.line).toBe('direct')

      // After another 800ms (1.6s total), 2nd failure resets immediately to upstream.
      await vi.advanceTimersByTimeAsync(800)
      expect(link.line).toBe('upstream')
      expect(link.ready).toBe(false)
    } finally {
      link.stop()
    }
  })

  it('auto-reroutes confirmed unsent writes before open frame, and never retries ambiguous POSTs after open is sent', async () => {
    const docTarget = new EventTarget()
    const winTarget = new EventTarget()
    const prevDoc = globalThis.document
    const prevWin = globalThis.window
    const prevLoc = globalThis.location
    try {
      ;(globalThis as any).document = {
        hidden: false,
        addEventListener: docTarget.addEventListener.bind(docTarget),
        removeEventListener: docTarget.removeEventListener.bind(docTarget),
      }
      ;(globalThis as any).window = {
        WebSocket: class {
          addEventListener() {}
          close() {}
        },
        isSecureContext: false,
        addEventListener: winTarget.addEventListener.bind(winTarget),
        removeEventListener: winTarget.removeEventListener.bind(winTarget),
      }
      ;(globalThis as any).location = new URL('https://example.test/')

      const { channel, sent } = fakePeer()
      const upstreamCalls: Array<{ url: string; method?: string; body?: unknown }> = []
      const originalFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input)
        if (url === '/rc/direct/signal') {
          return init?.method === 'POST' ? Response.json({ sessionId: 's-write', sdp: 'v=0' }) : healthy()
        }
        upstreamCalls.push({ url, method: init?.method, body: init?.body })
        return new Response('upstream-ok', { status: 200 })
      })

      const globals: Record<string, any> = { EventSource: class {} }
      const control = createDirectControl({
        globals,
        context: { entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'lan' } },
        originalFetch: originalFetch as typeof fetch,
        runtime: createRemoteRuntime('public'),
        onMuxLost: () => {},
      })
      const link = control.link!
      await settle()
      channel.readyState = 'open'
      channel.onopen?.()
      const ping = sent.find((f) => readType(f.payload) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
      await settle()
      expect(link.line).toBe('direct')

      // Case 1: Confirmed unsent POST (send('open') throws because send queue is full) -> safely reroutes upstream.
      const origSend = channel.send
      channel.send = () => {
        throw new Error('channel full')
      }
      const unsentRes = await control.routedFetch('/api/message', { method: 'POST', body: '{"msg":"unsent"}' })
      expect(await unsentRes.text()).toBe('upstream-ok')
      expect(upstreamCalls).toHaveLength(1)
      expect(upstreamCalls[0]).toMatchObject({ url: '/api/message', method: 'POST', body: '{"msg":"unsent"}' })
      channel.send = origSend

      // Case 2: Ambiguous POST (open frame already written to SCTP, then channel drops) -> NEVER retried upstream!
      const ambiguous = control.routedFetch('/api/approve', { method: 'POST', body: '{"approve":true}' })
      await settle()
      expect(sent.some((f) => readType(f.payload) === 'open')).toBe(true)
      channel.readyState = 'closed'
      channel.onclose?.()
      await expect(ambiguous).rejects.toThrow('直连通道已断开')
      expect(upstreamCalls).toHaveLength(1)

      // DirectUnsentError is thrown when direct fetch is called on a closed channel directly.
      await expect(link.fetch('/api/another', { method: 'POST', body: 'x' })).rejects.toBeInstanceOf(DirectUnsentError)
      link.stop()
    } finally {
      ;(globalThis as any).document = prevDoc
      ;(globalThis as any).window = prevWin
      ;(globalThis as any).location = prevLoc
    }
  })

  it('aborts in-flight /rc/direct/signal fetch on stop/reset and tears down stale connecting peer on checkLines(true)/reprobe', async () => {
    vi.useFakeTimers()
    const { peers } = fakePeer()
    const closedPeers: number[] = []
    const origClose = (globalThis.RTCPeerConnection as any).prototype.close
    ;(globalThis.RTCPeerConnection as any).prototype.close = function () {
      closedPeers.push(peers.indexOf(this))
      return origClose.call(this)
    }

    const signalAborts: AbortSignal[] = []
    const pendingOffers: Array<PromiseWithResolvers<Response>> = []
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ physical: 'wifi', vpn: false, entry: 'public' }),
      fetch: (_input, init) => {
        if (init?.method === 'POST') {
          if (init.signal) signalAborts.push(init.signal)
          const deferred = Promise.withResolvers<Response>()
          init.signal?.addEventListener('abort', () => deferred.reject(new DOMException('aborted', 'AbortError')), {
            once: true,
          })
          pendingOffers.push(deferred)
          return deferred.promise
        }
        return Promise.resolve(healthy())
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })

    try {
      void link.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(peers).toHaveLength(1)
      expect(signalAborts).toHaveLength(1)
      expect(signalAborts[0]!.aborted).toBe(false)

      // Network change (checkLines(true)) immediately aborts stale signal fetch, closes peer #0, and starts peer #1.
      link.checkLines(true)
      await vi.advanceTimersByTimeAsync(0)
      expect(signalAborts[0]!.aborted).toBe(true)
      expect(closedPeers).toContain(0)
      expect(peers).toHaveLength(2)
      expect(signalAborts).toHaveLength(2)
      expect(signalAborts[1]!.aborted).toBe(false)

      // Manual reprobe() also tears down stale connecting peer #1 and starts peer #2 immediately.
      link.reprobe('lan')
      await vi.advanceTimersByTimeAsync(0)
      expect(signalAborts[1]!.aborted).toBe(true)
      expect(closedPeers).toContain(1)
      expect(peers).toHaveLength(3)
      expect(signalAborts).toHaveLength(3)

      // stop() aborts peer #2's in-flight signal fetch so no orphan server session is created.
      link.stop()
      expect(signalAborts[2]!.aborted).toBe(true)
      expect(closedPeers).toContain(2)
    } finally {
      ;(globalThis.RTCPeerConnection as any).prototype.close = origClose
    }
  })

  it('does not refresh upstream cache TTL while icePaused and resumes LAN direct after 5m expiry or network change while respecting public preference', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_800_000_000_000)
    const memory = createLocalRouteMemory(storage())
    const { peers } = fakePeer()
    let pref: 'lan' | 'public' = 'lan'
    let hint = { physical: 'wifi', vpn: false, entry: 'public' as const }
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => pref,
      network: () => hint,
      routeMemory: memory,
      fetch: async (_input, init) =>
        init?.method === 'POST'
          ? Response.json({ sessionId: 's-ttl', sdp: 'v=0' })
          : new Response(null, { status: 204, headers: { 'x-dsh-line-preference': pref } }),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.probe()
      await link.start()
      expect(peers).toHaveLength(1)

      // Trigger 3 consecutive ICE timeouts on external Wi-Fi -> icePaused = true & upstream recorded once.
      await vi.advanceTimersByTimeAsync(30_000)
      await vi.advanceTimersByTimeAsync(1_000)
      await vi.advanceTimersByTimeAsync(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(peers).toHaveLength(3)
      expect(link.state().icePaused).toBe(true)
      const recordedAt = memory.read('wifi:public')?.at
      expect(recordedAt).toBeDefined()

      // Foreground resume after 2 minutes probes upstream but MUST NOT refresh wifi:public's timestamp!
      await vi.advanceTimersByTimeAsync(120_000)
      link.checkLines(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(memory.read('wifi:public')?.at).toBe(recordedAt)
      expect(link.state().icePaused).toBe(true)
      expect(peers).toHaveLength(3)

      // After 5-minute TTL expires (3m + 1ms more), visibilitychange checkLines(false) automatically resumes direct!
      await vi.advanceTimersByTimeAsync(UPSTREAM_WIFI_MEMORY_TTL_MS - 120_000 + 1)
      link.checkLines(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(link.state().icePaused).toBe(false)
      expect(peers).toHaveLength(4)

      // Now verify explicit 'public' preference stays paused even after TTL expiry.
      pref = 'public'
      await link.probe()
      await vi.advanceTimersByTimeAsync(30_000)
      await vi.advanceTimersByTimeAsync(1_000)
      await vi.advanceTimersByTimeAsync(30_000)
      await vi.advanceTimersByTimeAsync(2_000)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(link.state().icePaused).toBe(true)
      const peersBeforePublicCheck = peers.length
      await vi.advanceTimersByTimeAsync(UPSTREAM_WIFI_MEMORY_TTL_MS + 1_000)
      link.checkLines(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(peers).toHaveLength(peersBeforePublicCheck)

      // Switching back to 'lan' preference and changing fingerprint from cellular -> wifi wakes immediately.
      pref = 'lan'
      hint = { physical: 'cellular', vpn: false, entry: 'public' }
      await link.probe()
      expect(link.state().icePaused).toBe(true)
      hint = { physical: 'wifi', vpn: false, entry: 'public' }
      link.checkLines(false)
      await vi.advanceTimersByTimeAsync(0)
      expect(link.state().icePaused).toBe(false)
      expect(peers.length).toBeGreaterThan(peersBeforePublicCheck)
    } finally {
      link.stop()
    }
  })

  it('separates liveness from pong RTT so streaming data frames cannot fake low direct RTT', async () => {
    vi.useFakeTimers()
    const { channel, sent } = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      fetch: async (_input, init) => {
        if (init?.method === 'POST') return Response.json({ sessionId: 's-rtt', sdp: 'v=0' })
        // Fast upstream: 20ms RTT.
        vi.setSystemTime(Date.now() + 20)
        return healthy()
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    const lastPingId = () => readId(sent.findLast((f) => readType(f.payload) === 'ping')!.payload)
    try {
      await link.start()
      channel.readyState = 'open'
      channel.onopen?.()
      const firstPing = lastPingId()
      vi.setSystemTime(Date.now() + 5)
      channel.onmessage?.({ data: encode('pong', firstPing, new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')

      // Open a socket to receive streaming ws.text frames.
      const sock = link.socket('wss://example.test/api/remote.mux')
      const wsOpenId = readId(sent.find((f) => readType(f.payload) === 'ws.open')!.payload)
      channel.onmessage?.({ data: encode('ws.ack', wsOpenId, control({ ok: true })).buffer as ArrayBuffer })
      expect(sock.readyState).toBe(1)

      // Tick #1: ping sent; 5ms later a streaming ws.text frame arrives (proves liveness, must NOT fake 5ms RTT),
      // and an unmatched pong is ignored; real pong arrives at 900ms!
      await vi.advanceTimersByTimeAsync(5_000)
      const ping1 = lastPingId()
      await vi.advanceTimersByTimeAsync(5)
      channel.onmessage?.({
        data: encode('ws.text', wsOpenId, new Uint8Array([1, 65])).buffer as ArrayBuffer,
      })
      channel.onmessage?.({ data: encode('pong', 'wrong-id', new Uint8Array()).buffer as ArrayBuffer })
      // Wait 895ms more -> total 900ms real RTT when matching pong arrives.
      await vi.advanceTimersByTimeAsync(895)
      channel.onmessage?.({ data: encode('pong', ping1, new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('direct')

      // Tick #2: another streaming token at 5ms, real pong at 900ms -> 2nd consecutive degraded RTT -> falls back to upstream!
      await vi.advanceTimersByTimeAsync(4_100)
      const ping2 = lastPingId()
      await vi.advanceTimersByTimeAsync(5)
      channel.onmessage?.({
        data: encode('ws.text', wsOpenId, new Uint8Array([1, 66])).buffer as ArrayBuffer,
      })
      await vi.advanceTimersByTimeAsync(895)
      channel.onmessage?.({ data: encode('pong', ping2, new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(link.line).toBe('upstream')
    } finally {
      link.stop()
    }
  })

  it('probes cellular+vpn with a short 6s timeout and 1-strike fallback without poisoning wifi+vpn', async () => {
    vi.useFakeTimers()
    const memory = createLocalRouteMemory(storage())
    const { peers } = fakePeer()
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ physical: 'cellular', vpn: true, entry: 'public' }),
      routeMemory: memory,
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's-vpn', sdp: 'v=0' }) : healthy(),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await link.probe()
      await link.start()
      expect(peers).toHaveLength(1)
      expect(link.state().fingerprint).toBe('cellular+vpn:public')

      // Falls back promptly after 6s (not 3x30s = 90s!) and caches cellular+vpn:public -> upstream.
      await vi.advanceTimersByTimeAsync(6_000)
      expect(link.state().icePaused).toBe(true)
      expect(memory.read('cellular+vpn:public')?.line).toBe('upstream')
      expect(memory.read('wifi+vpn:public')).toBeUndefined()
      expect(memory.read('wifi:public')).toBeUndefined()
    } finally {
      link.stop()
    }

    // WireGuard/Tailscale case: when LAN IS reachable over cellular+vpn, direct connects and caches `direct`.
    const memory2 = createLocalRouteMemory(storage())
    const peer2 = fakePeer()
    const wg = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://example.test/',
      preference: () => 'lan',
      network: () => ({ physical: 'cellular', vpn: true, entry: 'public' }),
      routeMemory: memory2,
      fetch: async (_input, init) =>
        init?.method === 'POST' ? Response.json({ sessionId: 's-wg', sdp: 'v=0' }) : healthy(),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
    })
    try {
      await wg.start()
      expect(peer2.peers).toHaveLength(1)
      peer2.channel.readyState = 'open'
      peer2.channel.onopen?.()
      const ping = peer2.sent.find((f) => readType(f.payload) === 'ping')!
      peer2.channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
      await vi.advanceTimersByTimeAsync(0)
      expect(wg.line).toBe('direct')
      expect(memory2.read('cellular+vpn:public')?.line).toBe('direct')
    } finally {
      wg.stop()
    }
  })

  it('starts direct negotiation immediately and aborts doomed blind negotiation on cellular when native-ready arrives', async () => {
    vi.useFakeTimers()
    const docTarget = new EventTarget()
    const winTarget = new EventTarget()
    const prevDoc = globalThis.document
    const prevWin = globalThis.window
    const prevLoc = globalThis.location
    try {
      const winObj: Record<string, any> = {
        WebSocket: class {
          addEventListener() {}
          close() {}
        },
        isSecureContext: false,
        addEventListener: winTarget.addEventListener.bind(winTarget),
        removeEventListener: winTarget.removeEventListener.bind(winTarget),
      }
      ;(globalThis as any).document = {
        hidden: false,
        addEventListener: docTarget.addEventListener.bind(docTarget),
        removeEventListener: docTarget.removeEventListener.bind(docTarget),
      }
      ;(globalThis as any).window = winObj
      ;(globalThis as any).location = new URL('https://example.test/')
      vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 DshCarry/1.3', onLine: true })

      const { peers } = fakePeer()
      let offerSignal: AbortSignal | undefined
      const control = createDirectControl({
        globals: { EventSource: class {} },
        context: { entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'lan' } },
        originalFetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
          if (init?.method === 'POST') {
            offerSignal = init.signal ?? undefined
            return new Promise<Response>((_resolve, reject) => {
              init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
                once: true,
              })
            })
          }
          return healthy()
        }) as typeof fetch,
        runtime: createRemoteRuntime('public'),
        onMuxLost: () => {},
      })

      // Before the first timer tick, waiting for native bridge: no peer started yet.
      expect(peers).toHaveLength(0)

      // The fallback starts blind negotiation on the next tick with network=unknown.
      await vi.advanceTimersByTimeAsync(0)
      expect(peers).toHaveLength(1)
      expect(offerSignal?.aborted).toBe(false)

      // At 500ms native bridge arrives reporting cellular without VPN -> aborts doomed negotiation & pauses ICE!
      winObj.dshCarryNative = {
        getBridgeVersion: () => 1,
        getPlatform: () => 'android',
        getAppVersion: () => '1.3.5',
        setKeepScreenOn: () => true,
        getNetworkState: () => '{"physical":"cellular","vpn":false}',
      }
      winTarget.dispatchEvent(new Event('dsh-rc-native-ready'))
      await vi.advanceTimersByTimeAsync(0)
      expect(offerSignal?.aborted).toBe(true)
      expect(control.link!.state().icePaused).toBe(true)
      control.link!.stop()
    } finally {
      vi.unstubAllGlobals()
      ;(globalThis as any).document = prevDoc
      ;(globalThis as any).window = prevWin
      ;(globalThis as any).location = prevLoc
    }
  })
  it('serves whitelisted /plugins/ assets over the WebRTC direct link and rejects non-static paths', async () => {
    const docTarget = new EventTarget()
    const winTarget = new EventTarget()
    const swTarget = new EventTarget()
    const prevDoc = globalThis.document
    const prevWin = globalThis.window
    const prevLoc = globalThis.location
    try {
      ;(globalThis as any).document = {
        hidden: false,
        addEventListener: docTarget.addEventListener.bind(docTarget),
        removeEventListener: docTarget.removeEventListener.bind(docTarget),
      }
      ;(globalThis as any).window = {
        WebSocket: class {
          addEventListener() {}
          close() {}
        },
        isSecureContext: true,
        addEventListener: winTarget.addEventListener.bind(winTarget),
        removeEventListener: winTarget.removeEventListener.bind(winTarget),
      }
      ;(globalThis as any).location = new URL('https://example.test/')
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 Phone',
        onLine: true,
        serviceWorker: {
          addEventListener: swTarget.addEventListener.bind(swTarget),
          register: vi.fn(async () => ({})),
        },
      })
      const { channel, sent } = fakePeer()
      const control = createDirectControl({
        globals: { EventSource: class {} },
        context: { entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'lan' } },
        originalFetch: (async (_input: RequestInfo | URL, init?: RequestInit) =>
          init?.method === 'POST' ? Response.json({ sessionId: 's-asset', sdp: 'v=0' }) : healthy()) as typeof fetch,
        runtime: createRemoteRuntime('public'),
        onMuxLost: () => {},
      })
      await settle()
      channel.readyState = 'open'
      channel.onopen?.()
      const ping = sent.find((f) => readType(f.payload) === 'ping')!
      channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
      await settle()
      expect(control.link!.line).toBe('direct')
      const fetchSpy = vi
        .spyOn(control.link!, 'fetch')
        .mockResolvedValue(new Response('direct-plugin', { status: 200 }))
      const ask = (url: string) =>
        new Promise<any>((resolve) => {
          const event = Object.assign(new Event('message'), {
            data: { type: 'dsh-direct-asset', url },
            ports: [{ postMessage: (value: any) => resolve(value) }],
            source: { scriptURL: 'https://example.test/rc/pwa-sw.js' },
          })
          swTarget.dispatchEvent(event)
        })
      const assetUrl = 'https://example.test/plugins/??a/client.js&rev=r2'
      const result = await ask(assetUrl)
      expect(result.status).toBe(200)
      expect(fetchSpy).toHaveBeenCalledExactlyOnceWith(new URL(assetUrl))
      fetchSpy.mockClear()
      for (const url of [
        'https://evil.test/plugins/??a/client.js&rev=r2',
        'https://example.test/api/state?rev=r2',
        'https://example.test/rc/pair?rev=r2',
        'https://example.test/rc/direct/signal?rev=r2',
        'https://example.test/plugins/plain.js',
      ]) {
        expect(await ask(url), url).toBeNull()
      }
      expect(fetchSpy).not.toHaveBeenCalled()
      control.link!.stop()
    } finally {
      vi.unstubAllGlobals()
      ;(globalThis as any).document = prevDoc
      ;(globalThis as any).window = prevWin
      ;(globalThis as any).location = prevLoc
    }
  })

  it('waits briefly for a connecting direct link and returns null when the 5s window expires', async () => {
    vi.useFakeTimers()
    const docTarget = new EventTarget()
    const winTarget = new EventTarget()
    const swTarget = new EventTarget()
    const prevDoc = globalThis.document
    const prevWin = globalThis.window
    const prevLoc = globalThis.location
    try {
      ;(globalThis as any).document = {
        hidden: false,
        addEventListener: docTarget.addEventListener.bind(docTarget),
        removeEventListener: docTarget.removeEventListener.bind(docTarget),
      }
      ;(globalThis as any).window = {
        WebSocket: class {
          addEventListener() {}
          close() {}
        },
        isSecureContext: true,
        addEventListener: winTarget.addEventListener.bind(winTarget),
        removeEventListener: winTarget.removeEventListener.bind(winTarget),
      }
      ;(globalThis as any).location = new URL('https://example.test/')
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 Phone',
        onLine: true,
        serviceWorker: {
          addEventListener: swTarget.addEventListener.bind(swTarget),
          register: vi.fn(async () => ({})),
        },
      })
      const stub = {
        line: 'upstream' as const,
        ready: false,
        fetch: vi.fn(async () => new Response('direct', { status: 200 })),
        state: () => ({ ready: false, line: 'upstream' }),
        reconnectSockets: () => {},
        invalidateUpstream: () => {},
        checkLines: () => {},
      }
      const control = createDirectControl({
        globals: { __DSH_TEST_DIRECT__: stub, EventSource: class {} },
        context: { entry: 'public', direct: { signal: '/rc/direct/signal', preference: 'public' } },
        originalFetch: (async () => healthy()) as typeof fetch,
        runtime: createRemoteRuntime('public'),
        onMuxLost: () => {},
      })
      const ask = () =>
        new Promise<any>((resolve) => {
          const event = Object.assign(new Event('message'), {
            data: { type: 'dsh-direct-asset', url: 'https://example.test/plugins/??a/client.js&rev=r2' },
            ports: [{ postMessage: (value: any) => resolve(value) }],
            source: { scriptURL: 'https://example.test/rc/pwa-sw.js' },
          })
          swTarget.dispatchEvent(event)
        })
      let expired: any = 'pending'
      void ask().then((value) => {
        expired = value
      })
      await vi.advanceTimersByTimeAsync(5_000)
      expect(expired).toBeNull()
      expect(stub.fetch).not.toHaveBeenCalled()
      expect(control.link).toBe(stub)
    } finally {
      vi.useRealTimers()
      vi.unstubAllGlobals()
      ;(globalThis as any).document = prevDoc
      ;(globalThis as any).window = prevWin
      ;(globalThis as any).location = prevLoc
    }
  })
})

it('ignores an old offer rejection after a network change starts a replacement peer', async () => {
  const { peers, Peer } = fakePeer()
  const old = Promise.withResolvers<{ type: string; sdp: string }>()
  vi.spyOn(Peer.prototype, 'createOffer').mockImplementationOnce(() => old.promise)
  const link = remoteDirect({
    signalPath: '/rc/direct/signal',
    baseUrl: () => 'https://gateway.example/',
    preference: () => 'lan',
    fetch: async (_, init) =>
      init?.method === 'POST' ? Response.json({ sessionId: 'replacement', sdp: 'v=0' }) : healthy(),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  })
  try {
    const first = link.start()
    link.checkLines(true)
    await vi.waitFor(() => expect(link.state().session).toBe('replacement'))
    old.reject(new Error('previous network gone'))
    await first
    expect(peers).toHaveLength(2)
    expect(link.state().session).toBe('replacement')
  } finally {
    link.stop()
  }
})

describe('manual route preference reprobe', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).RTCPeerConnection
  })

  /** An open direct peer whose selected line follows `pref`, plus a routed fetch that routes by `link.line`. */
  const phone = async (initial: 'lan' | 'public') => {
    const pref = { value: initial }
    const { channel, sent } = fakePeer()
    const get = vi.fn(async () => healthy())
    const link = remoteDirect({
      signalPath: '/rc/direct/signal',
      baseUrl: () => 'https://phone.test/',
      preference: () => pref.value,
      localPreference: () => pref.value,
      fetch: async (_input, init) => (init?.method === 'POST' ? Response.json({ sessionId: 's', sdp: 'v=0' }) : get()),
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval() {},
    })
    await link.start()
    channel.readyState = 'open'
    channel.onopen?.()
    const ping = sent.find((frame) => readType(frame.payload) === 'ping')!
    channel.onmessage?.({ data: encode('pong', readId(ping.payload), new Uint8Array()).buffer as ArrayBuffer })
    expect(link.ready).toBe(true)
    const originalFetch = vi.fn(async () => healthy())
    const routed = createRoutedFetch(
      link,
      originalFetch as unknown as typeof fetch,
      new URL('https://phone.test/'),
      () => ({ type: 'wifi', entry: 'public' }),
    )
    return { pref, channel, sent, get, link, originalFetch, routed }
  }

  it('measures the public entry right after switching away from LAN with an open peer', async () => {
    const { pref, sent, link, originalFetch, routed } = await phone('lan')
    try {
      expect(link.line).toBe('direct')
      pref.value = 'public'
      link.reprobe('public')
      // The new preference is on the live line before any probe settles, and the open peer is kept.
      expect(link.line).toBe('upstream')
      expect(link.ready).toBe(true)
      expect(link.state().icePaused).toBe(false)
      const before = sent.length
      const response = await routed('/rc/ping', { cache: 'no-store', redirect: 'error' })
      expect(response.status).toBe(204)
      expect(originalFetch).toHaveBeenCalledOnce()
      expect(sent.slice(before).filter((frame) => readType(frame.payload) === 'open')).toHaveLength(0)
    } finally {
      link.stop()
    }
  })

  it('measures the LAN direct line right after switching away from public with an open peer', async () => {
    const { pref, channel, sent, link, originalFetch, routed } = await phone('public')
    try {
      expect(link.line).toBe('upstream')
      pref.value = 'lan'
      link.reprobe('lan')
      expect(link.line).toBe('direct')
      expect(link.ready).toBe(true)
      const pending = routed('/rc/ping', { cache: 'no-store', redirect: 'error' })
      await settle()
      const id = readId(sent.map((frame) => frame.payload).find((bytes) => readType(bytes) === 'open')!)
      channel.onmessage?.({ data: encode('result', id, control({ status: 204, headers: {} })).buffer as ArrayBuffer })
      channel.onmessage?.({ data: encode('done', id, new Uint8Array()).buffer as ArrayBuffer })
      expect((await pending).status).toBe(204)
      expect(originalFetch).not.toHaveBeenCalled()
    } finally {
      link.stop()
    }
  })
})
