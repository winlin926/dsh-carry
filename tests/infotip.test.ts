import * as React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmDialog, InfoTip } from '../src/client/components/Primitives.js'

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
  useId: () => 'test-id',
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
  const clickListeners = new Map<(ev: any) => void, boolean>()
  const keyListeners = new Map<(ev: any) => void, boolean>()
  ;(globalThis as Record<string, unknown>).Node = class FakeNode {}
  ;(globalThis as Record<string, unknown>).document = {
    addEventListener: (type: string, fn: (ev: any) => void, capture = false) => {
      if (type === 'click') clickListeners.set(fn, Boolean(capture))
      if (type === 'keydown') keyListeners.set(fn, Boolean(capture))
    },
    removeEventListener: (type: string, fn: (ev: any) => void, capture = false) => {
      if (type === 'click' && clickListeners.get(fn) === Boolean(capture)) clickListeners.delete(fn)
      if (type === 'keydown' && keyListeners.get(fn) === Boolean(capture)) keyListeners.delete(fn)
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

  // Re-render while open so useEffect registers capture-phase document listeners.
  InfoTip({ text: 'Helpful hint' })
  expect(clickListeners.size).toBe(1)
  expect([...clickListeners.values()]).toEqual([true])
  expect(keyListeners.size).toBe(1)
  expect([...keyListeners.values()]).toEqual([true])

  // Clicking inside keeps it open.
  for (const fn of clickListeners.keys()) fn({ target: insideNode })
  expect(hooks.open).toBe(true)

  // Clicking outside closes it.
  for (const fn of clickListeners.keys()) fn({ target: outsideNode })
  expect(hooks.open).toBe(false)

  // Re-open and press Escape -> closes tip AND stops propagation / prevents default.
  hooks.open = true
  InfoTip({ text: 'Helpful hint' })
  let prevented = false
  let stopped = false
  for (const fn of keyListeners.keys()) {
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

  // Re-rendering while closed cleans up listeners with matching capture flag.
  InfoTip({ text: 'Helpful hint' })
  expect(clickListeners.size).toBe(0)
  expect(keyListeners.size).toBe(0)
})

it('closes an open InfoTip A when clicking another InfoTip B trigger whose onClick stops propagation', () => {
  const captureClicks = new Set<(ev: any) => void>()
  ;(globalThis as Record<string, unknown>).Node = class FakeNode {}
  ;(globalThis as Record<string, unknown>).document = {
    addEventListener: (type: string, fn: (ev: any) => void, capture = false) => {
      if (type === 'click' && capture) captureClicks.add(fn)
    },
    removeEventListener: (type: string, fn: (ev: any) => void, capture = false) => {
      if (type === 'click' && capture) captureClicks.delete(fn)
    },
  }

  const tipANode = new (globalThis as any).Node()
  const tipBButtonNode = new (globalThis as any).Node()
  hooks.tipEl = { contains: (target: unknown) => target === tipANode }

  // Open InfoTip A and mount its capture-phase click listener.
  hooks.open = true
  InfoTip({ text: 'Tip A' })
  expect(captureClicks.size).toBe(1)

  // Simulate clicking InfoTip B's trigger: capture phase runs before B's bubble onClick stopPropagation().
  let bBubbleStopped = false
  for (const fn of captureClicks) fn({ target: tipBButtonNode })
  const tipBTree = InfoTip({ text: 'Tip B' })
  const tipBButton = (tipBTree.props as { children: React.ReactElement[] }).children[0]!
  // InfoTip A is already closed before B's stopPropagation runs.
  expect(hooks.open).toBe(false)
  ;(tipBButton.props as { onClick: (ev: any) => void }).onClick({
    preventDefault: () => {},
    stopPropagation: () => {
      bBubbleStopped = true
    },
  })
  expect(bBubbleStopped).toBe(true)
  expect(hooks.open).toBe(true)
})

it('renders ConfirmDialog only when open and wires cancel/confirm actions', () => {
  const onConfirm = vi.fn()
  const onCancel = vi.fn()
  expect(
    ConfirmDialog({
      open: false,
      title: 'Revoke device?',
      description: 'Needs re-pairing.',
      confirmLabel: 'Revoke',
      cancelLabel: 'Cancel',
      danger: true,
      onConfirm,
      onCancel,
    }),
  ).toBeNull()

  const tree = ConfirmDialog({
    open: true,
    title: 'Revoke device?',
    description: 'Needs re-pairing.',
    confirmLabel: 'Revoke',
    cancelLabel: 'Cancel',
    danger: true,
    onConfirm,
    onCancel,
  })!
  expect(tree.type).toBe('dialog')
  const buttons: React.ReactElement<Record<string, unknown>>[] = []
  const walk = (node: React.ReactNode) => {
    for (const child of React.Children.toArray(node)) {
      if (!React.isValidElement<Record<string, unknown>>(child)) continue
      if (child.type === 'button') buttons.push(child)
      if (child.props.children) walk(child.props.children as React.ReactNode)
    }
  }
  walk(tree)
  expect(buttons).toHaveLength(2)
  ;(buttons[0]!.props.onClick as () => void)()
  expect(onCancel).toHaveBeenCalledTimes(1)
  expect(buttons[1]!.props.className).toContain('dsrc-button-danger')
  ;(buttons[1]!.props.onClick as () => void)()
  expect(onConfirm).toHaveBeenCalledTimes(1)
})
