import type { ConsoleEntry, NetworkEntry } from '../types.js'

const LIMIT = 20
/** Our own endpoints; watching them would report our own upload failures as page errors. */
const RESERVED_PATH = '/_carry_/'

export interface Collector {
  console: () => ConsoleEntry[]
  network: () => NetworkEntry[]
}

function push<T>(list: T[], item: T): void {
  list.push(item)
  if (list.length > LIMIT) list.shift()
}

function describe(value: unknown): string {
  if (value instanceof Error) return value.stack ?? value.message
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

interface XhrMeta {
  method: string
  url: string
  started: number
}

type XhrOpen = (this: XMLHttpRequest, method: string, url: string, isAsync?: boolean) => void
type XhrSend = (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) => void

/**
 * Records the console noise a phone browser cannot show and the requests that failed.
 * Bounded, because this rides along with every annotation.
 */
export function installCollectors(win: Window & typeof globalThis): Collector {
  const consoleEntries: ConsoleEntry[] = []
  const networkEntries: NetworkEntry[] = []
  const record = (level: string, values: unknown[]): void => {
    push(consoleEntries, { level, text: values.map(describe).join(' ').slice(0, 500), at: Date.now() })
  }

  const native = win.console
  for (const level of ['error', 'warn'] as const) {
    const original = native[level].bind(native)
    native[level] = (...values: unknown[]) => {
      record(level, values)
      original(...values)
    }
  }
  win.addEventListener('error', (event) => record('error', [(event as ErrorEvent).message]))
  win.addEventListener('unhandledrejection', (event) =>
    record('error', ['unhandled', (event as PromiseRejectionEvent).reason]),
  )

  const nativeFetch = win.fetch.bind(win)
  win.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const started = Date.now()
    const method = init?.method ?? 'GET'
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (url.includes(RESERVED_PATH)) return nativeFetch(input, init)
    try {
      const response = await nativeFetch(input, init)
      if (!response.ok) {
        push(networkEntries, {
          method,
          url: url.slice(0, 400),
          status: response.status,
          ok: false,
          ms: Date.now() - started,
        })
      }
      return response
    } catch (error) {
      push(networkEntries, { method, url: url.slice(0, 400), status: 0, ok: false, ms: Date.now() - started })
      throw error
    }
  }

  const Xhr = win.XMLHttpRequest
  if (Xhr) {
    const meta = new WeakMap<XMLHttpRequest, XhrMeta>()
    const nativeOpen = Xhr.prototype.open as unknown as XhrOpen
    const nativeSend = Xhr.prototype.send as unknown as XhrSend
    Xhr.prototype.open = function open(this: XMLHttpRequest, method: string, url: string, isAsync?: boolean) {
      meta.set(this, { method, url: String(url), started: 0 })
      nativeOpen.call(this, method, url, isAsync)
    } as typeof Xhr.prototype.open
    Xhr.prototype.send = function send(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      const entry = meta.get(this)
      if (entry && !entry.url.includes(RESERVED_PATH)) {
        entry.started = Date.now()
        this.addEventListener('loadend', () => {
          if (this.status === 0 || this.status >= 400) {
            push(networkEntries, {
              method: entry.method,
              url: entry.url.slice(0, 400),
              status: this.status,
              ok: false,
              ms: Date.now() - entry.started,
            })
          }
        })
      }
      nativeSend.call(this, body)
    } as typeof Xhr.prototype.send
  }

  return { console: () => [...consoleEntries], network: () => [...networkEntries] }
}
