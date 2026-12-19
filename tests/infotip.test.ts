import * as React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmDialog } from '../src/client/components/Primitives.js'

const hooks = vi.hoisted(() => ({
  cleanup: undefined as (() => void) | undefined,
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof React>()),
  useRef: () => ({ current: null }),
  useId: () => 'test-id',
  useEffect: (effect: () => undefined | (() => void)) => {
    hooks.cleanup?.()
    hooks.cleanup = effect() ?? undefined
  },
}))

afterEach(() => {
  hooks.cleanup?.()
  hooks.cleanup = undefined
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
