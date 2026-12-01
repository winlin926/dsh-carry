import type * as React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { InfoTip } from '../src/client/components/Primitives.js'

const hooks = vi.hoisted(() => ({
  open: false,
  cleanup: undefined as (() => void) | undefined,
  tipEl: null as { contains: (target: unknown) => boolean } | null,
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useState: () => [
    hooks.open,
    (next: boolean | ((value: boolean) => boolean)) => {
      hooks.open = typeof next === 'function' ? next(hooks.open) : next
    },
  ],
  useRef: () => ({ current: hooks.tipEl }),
  useEffect: (effect: () => undefined | (() => void)) => {
    hooks.cleanup?.()
    hooks.cleanup = effect() ?? undefined
  },
}))

const prevDoc = globalThis.document
const prevNode = globalThis.Node

afterEach(() => {
  hooks.cleanup?.()
  hooks.cleanup = undefined
  hooks.open = false
  hooks.tipEl = null
  ;(globalThis as Record<string, unknown>).document = prevDoc
  ;(globalThis as Record<string, unknown>).Node = prevNode
})

it('closes InfoTip on outside click and Escape (stopping propagation so outer dialog stays open)', () => {
  const clickListeners = new Set<(ev: any) => void>()
  const keyListeners = new Set<(ev: any) => void>()
  ;(globalThis as Record<string, unknown>).Node = class FakeNode {}
  ;(globalThis as Record<string, unknown>).document = {
    addEventListener: (type: string, fn: (ev: any) => void) => {
      if (type === 'click') clickListeners.add(fn)
      if (type === 'keydown') keyListeners.add(fn)
    },
    removeEventListener: (type: string, fn: (ev: any) => void) => {
      if (type === 'click') clickListeners.delete(fn)
      if (type === 'keydown') keyListeners.delete(fn)
    },
  }

  const insideNode = new (globalThis as any).Node()
  const outsideNode = new (globalThis as any).Node()
  hooks.tipEl = { contains: (target: unknown) => target === insideNode }

  // Open the tip via button click.
  const closedTree = InfoTip({ text: 'Helpful hint' })
  const button = (closedTree.props as { children: React.ReactElement[] }).children[0]!
  ;(button.props as { onClick: (ev: any) => void }).onClick({
    preventDefault: () => {},
    stopPropagation: () => {},
  })
  expect(hooks.open).toBe(true)

  // Re-render while open so useEffect registers document listeners.
  InfoTip({ text: 'Helpful hint' })
  expect(clickListeners.size).toBe(1)
  expect(keyListeners.size).toBe(1)

  // Clicking inside keeps it open.
  for (const fn of clickListeners) fn({ target: insideNode })
  expect(hooks.open).toBe(true)

  // Clicking outside closes it.
  for (const fn of clickListeners) fn({ target: outsideNode })
  expect(hooks.open).toBe(false)

  // Re-open and press Escape -> closes tip AND stops propagation / prevents default.
  hooks.open = true
  InfoTip({ text: 'Helpful hint' })
  let prevented = false
  let stopped = false
  for (const fn of keyListeners) {
    fn({
      key: 'Escape',
      preventDefault: () => {
        prevented = true
      },
      stopPropagation: () => {
        stopped = true
      },
    })
  }
  expect(hooks.open).toBe(false)
  expect(prevented).toBe(true)
  expect(stopped).toBe(true)

  // Re-rendering while closed cleans up listeners.
  InfoTip({ text: 'Helpful hint' })
  expect(clickListeners.size).toBe(0)
  expect(keyListeners.size).toBe(0)
})
