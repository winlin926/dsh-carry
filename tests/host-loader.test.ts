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
  createLoaderObserver(vi.fn(), vi.fn(), mode).watch(facade)
  expect(facade.create()).toBe(42)
  expect(mode).toHaveBeenCalledWith('absent')
})

it('observes registrations once and preserves host arguments and results', () => {
  const observe = vi.fn()
  const create = () => true
  const load = (...args: unknown[]) => args
  const facade = { mode: 'queue', pendingQueue: [{ id: 'queued' }], create, load }
  const loader = createLoaderObserver(vi.fn(), observe, vi.fn())
  loader.watch(facade)
  loader.watch(facade)
  expect(facade.create()).toBe(true)
  expect(facade.load({ id: 'live' }, 'extension')).toEqual([{ id: 'live' }, 'extension'])
  loader.disconnect()
  expect(facade.create).toBe(create)
  expect(facade.load).toBe(load)
  facade.load({ id: 'lazy' })
  expect(observe.mock.calls).toEqual([['queued'], ['live']])
})
