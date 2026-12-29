import type { Dispatcher, RequestInit as UndiciRequestInit } from 'undici'

export function createOutboundProxy(address?: string) {
  let dispatcher: Dispatcher | undefined
  let proxyFetch: typeof import('undici').fetch | undefined
  let destroy: (() => Promise<void>) | undefined
  const ready = address
    ? import('undici').then((undici) => {
        const agent = new undici.ProxyAgent(address)
        dispatcher = agent
        proxyFetch = undici.fetch
        destroy = () => agent.destroy()
      })
    : Promise.resolve()
  return {
    address,
    async fetch(input: string | URL, init?: RequestInit): Promise<Response> {
      await ready
      return dispatcher && proxyFetch
        ? ((await proxyFetch(input, { ...init, dispatcher } as UndiciRequestInit)) as unknown as Response)
        : fetch(input, init)
    },
    async close() {
      await ready
      await destroy?.()
    },
  }
}

export type OutboundProxy = ReturnType<typeof createOutboundProxy>
