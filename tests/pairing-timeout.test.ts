import { webcrypto } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import { pairingPage } from '../src/pages.js'

it('times out ambiguous pairing requests after 30 seconds and leaves a retry available', async () => {
  const page = pairingPage()
  const element = () => ({
    textContent: '',
    hidden: true,
    disabled: true,
    lang: '',
    onclick: undefined as (() => void) | undefined,
  })
  const elements: Record<string, ReturnType<typeof element>> = {
    confirm: element(),
    state: element(),
    error: element(),
    progress: element(),
    enter: element(),
    language: element(),
  }
  if (!page.includes('id="confirm"')) {
    delete (elements as Record<string, unknown>).confirm
  }
  const timers = new Map<number, { callback: () => void; delay: number }>()
  let sequence = 0
  let signal: AbortSignal | undefined
  const fetch = (_path: string, init: { signal?: AbortSignal }) => {
    signal = init.signal
    return new Promise<Response>((_resolve, reject) => {
      signal!.addEventListener('abort', () => {
        const error = new Error('aborted')
        error.name = 'AbortError'
        reject(error)
      })
    })
  }
  const location = { hash: '#pair=scan-token', pathname: '/pair', search: '', replace: () => {} }
  const document = {
    hidden: false,
    title: '',
    documentElement: { lang: '' },
    querySelectorAll: () => [],
    getElementById: (id: string) => elements[id] ?? null,
    addEventListener: () => {},
  }
  const ready = runInNewContext(page.match(/<script>([\s\S]*?)<\/script>/)![1]!, {
    document,
    location,
    history: { replaceState: () => {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    URLSearchParams,
    atob,
    crypto: webcrypto,
    navigator: {},
    AbortController,
    fetch,
    setTimeout: (callback: () => void, delay: number) => {
      timers.set(++sequence, { callback, delay })
      return sequence
    },
    clearTimeout: (id: number) => {
      timers.delete(id)
    },
  }) as Promise<void>
  await expect.poll(() => signal !== undefined).toBe(true)
  expect(signal!.aborted).toBe(false)
  const pending = [...timers.entries()].filter(([, timer]) => timer.delay === 30000)
  expect(pending).toHaveLength(1)
  timers.delete(pending[0]![0])
  pending[0]![1].callback()
  await ready
  expect(signal!.aborted).toBe(true)
  expect(timers.size).toBe(0)
  expect(elements.state!.textContent).toContain('暂时无法连接')
  expect(elements.enter!.hidden).toBe(false)
})
