import { expect, it, vi } from 'vitest'
import { createLoaderObserver, readGraph } from '../src/boot/host-loader.js'

it('ignores malformed batches and keeps frozen host loaders usable', () => {
  const graph = readGraph({
    rev: 'v1',
    entries: [{ id: 'one', url: '/one.js' }],
    batches: [null, { url: '/bad', entries: [null] }, { url: '/ok', entries: ['one'] }],
  })
  expect(graph?.batches).toEqual([{ url: '/ok', entries: ['one'] }])
  const mode = vi.fn()
  const facade = Object.freeze({ mode: 'queue', create: () => 42 })
  createLoaderObserver(vi.fn(), vi.fn(), mode)(facade)
  expect(facade.create()).toBe(42)
  expect(mode).toHaveBeenCalledWith('absent')
})

it('observes registrations once and preserves host arguments and results', () => {
  const observe = vi.fn()
  const facade = { mode: 'queue', pendingQueue: ['queued'], create: () => true, load: (...args: unknown[]) => args }
  const install = createLoaderObserver(vi.fn(), observe, vi.fn())
  install(facade)
  install(facade)
  expect(facade.create()).toBe(true)
  expect(facade.load('live', 'extension')).toEqual(['live', 'extension'])
  expect(observe.mock.calls).toEqual([['queued'], ['live']])
})
