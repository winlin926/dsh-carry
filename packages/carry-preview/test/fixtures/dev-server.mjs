import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

const PAGE = [
  '<!doctype html><html><head><title>carry fixture</title></head><body>',
  '<h1>carry fixture</h1>',
  '<div class="card"><button id="submit" class="primary">提交</button></div>',
  '<p id="ws">ws:pending</p>',
  '<script>',
  'const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/hmr")',
  'ws.onmessage = (event) => { document.getElementById("ws").textContent = "ws:" + event.data }',
  'ws.onopen = () => ws.send("ping")',
  'fetch("/api/missing").catch(() => {})',
  'setTimeout(() => console.error("fixture boom"), 50)',
  '</script>',
  '</body></html>',
].join('\n')

function accept(key) {
  return createHash('sha1').update(key + GUID).digest('base64')
}

function parseFrame(buffer) {
  if (buffer.length < 2) return undefined
  const opcode = buffer[0] & 0x0f
  const masked = (buffer[1] & 0x80) !== 0
  let length = buffer[1] & 0x7f
  let offset = 2
  if (length === 126) {
    if (buffer.length < 4) return undefined
    length = buffer.readUInt16BE(2)
    offset = 4
  }
  const maskLength = masked ? 4 : 0
  if (buffer.length < offset + maskLength + length) return undefined
  const mask = masked ? buffer.subarray(offset, offset + 4) : undefined
  offset += maskLength
  const payload = Buffer.from(buffer.subarray(offset, offset + length))
  if (mask) for (let index = 0; index < payload.length; index++) payload[index] ^= mask[index % 4]
  return { opcode, payload, rest: buffer.subarray(offset + length) }
}

function frame(payload) {
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload])
  const head = Buffer.alloc(4)
  head[0] = 0x81
  head[1] = 126
  head.writeUInt16BE(payload.length, 2)
  return Buffer.concat([head, payload])
}

/** A dependency-free dev server: HTML page, 500 endpoint, gzip endpoint, binary endpoint and a WS echo. */
export function startDevServer(port = 0) {
  const requests = []
  let boundPort = port
  const server = createServer((req, res) => {
    const url = req.url ?? '/'
    requests.push({
      url,
      host: req.headers.host,
      origin: req.headers.origin,
      cookie: req.headers.cookie,
      encoding: req.headers['accept-encoding'],
    })
    if (url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(PAGE)
      return
    }
    if (url === '/gzip') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip' })
      res.end(gzipSync(Buffer.from(PAGE)))
      return
    }
    if (url === '/csp') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'",
      })
      res.end(PAGE)
      return
    }
    if (url === '/redirect') {
      res.writeHead(302, { location: 'http://127.0.0.1:' + boundPort + '/next?x=1' })
      res.end()
      return
    }
    if (url === '/binary') {
      const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x03])
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': bytes.length })
      res.end(bytes)
      return
    }
    if (url.startsWith('/api/')) {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end('{"error":"fixture failure"}')
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found')
  })

  server.on('upgrade', (req, socket) => {
    requests.push({ url: req.url, host: req.headers.host, origin: req.headers.origin, upgrade: true })
    if (!String(req.url ?? '').startsWith('/hmr')) {
      socket.destroy()
      return
    }
    const key = String(req.headers['sec-websocket-key'] ?? '')
    socket.write(
      ['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Accept: ' + accept(key), '', ''].join('\r\n'),
    )
    let pending = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk])
      for (;;) {
        const parsed = parseFrame(pending)
        if (!parsed) break
        pending = parsed.rest
        if (parsed.opcode === 8) {
          socket.end()
          return
        }
        if (parsed.opcode === 1) socket.write(frame(Buffer.from('echo:' + parsed.payload.toString('utf8'))))
      }
    })
    socket.on('error', () => socket.destroy())
  })

  const ready = new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    const address = server.address()
    boundPort = typeof address === 'object' && address ? address.port : port
    resolve({ port: boundPort })
  }))

  return {
    ready,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve(undefined))),
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dev = startDevServer(Number(process.argv[2] ?? 5173))
  dev.ready.then(({ port }) => process.stdout.write('fixture dev server on http://127.0.0.1:' + port + '\n'))
}
