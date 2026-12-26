// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ConfirmDialog } from '../src/client/components/Primitives.js'
import { button } from './fixtures/panel.js'

it('focuses Cancel, reports errors and blocks both actions while busy', () => {
  const props = {
    title: 'Revoke device?',
    description: 'Needs re-pairing.',
    confirmLabel: 'Revoke',
    cancelLabel: 'Cancel',
    danger: true,
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  }
  const { rerender } = render(<ConfirmDialog {...props} open={false} />)
  expect(screen.queryByRole('dialog')).toBeNull()
  rerender(<ConfirmDialog {...props} open />)
  const dialog = screen.getByRole('dialog', { name: props.title, description: props.description })
  expect(document.activeElement).toBe(button('Cancel'))
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(button('Cancel'))
  fireEvent.click(button('Revoke'))
  rerender(<ConfirmDialog {...props} open busy error="offline" />)
  expect(screen.getByRole('alert').textContent).toBe('offline')
  expect(button('Revoke').disabled).toBe(true)
  fireEvent.keyDown(dialog, { key: 'Escape' })
  fireEvent.click(button('Revoke'))
  expect(props.onCancel).toHaveBeenCalledOnce()
  expect(props.onConfirm).toHaveBeenCalledOnce()
})
