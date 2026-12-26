// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PairingPrompt, type Waiting } from '../src/client/components/SidebarEntry.js'
import { button, en, zh } from './fixtures/panel.js'

function makeWaiting(requests: Waiting['requests'], servicePairings: Waiting['servicePairings'] = []): Waiting {
  return {
    enabled: true,
    node: { name: 'DSH', fingerprint: 'a'.repeat(32), fingerprintGroups: 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-0000-1111' },
    requests,
    servicePairings,
  }
}

function request(id: string, name: string): Waiting['requests'][number] {
  return { id, name, via: 'lan', nodeConfirmed: true, expiresAt: Date.now() + 300_000 }
}

const prompt = (waiting: Waiting, locale = en) => <PairingPrompt waiting={waiting} locale={locale} onDone={() => {}} />
const cancel = () => fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))

it('shows the fingerprint before approving a self-hosted request', () => {
  const waiting = makeWaiting([], [{ requestId: 'service-1', deviceName: 'Phone', expiresAt: Date.now() + 30000 }])
  render(prompt(waiting))
  expect(screen.getByRole('dialog').textContent).toContain(waiting.node.fingerprintGroups)
})

it.each(['cancel', 'Later', '稍后处理'])(
  'dismisses only the pending request via %s until it leaves the queue',
  (how) => {
    const show = (...ids: string[]) =>
      prompt(makeWaiting(ids.map((id) => request(id, id))), how === '稍后处理' ? zh : en)
    const { rerender } = render(show('Phone 1'))
    expect(document.activeElement).toBe(screen.getByRole('heading'))
    expect(button(/Allow connection|允许连接/).disabled).toBe(false)
    if (how === 'cancel') expect(cancel()).toBe(true)
    else fireEvent.click(button(how))
    rerender(show('Phone 1'))
    expect(screen.queryByRole('dialog')).toBeNull()
    rerender(show('Phone 1', 'Phone 2'))
    expect(screen.getByRole('dialog').textContent).toContain('Phone 2')
    expect(document.activeElement).toBe(screen.getByRole('heading'))
    rerender(show())
    rerender(show('Phone 1'))
    expect(screen.getByRole('dialog').textContent).toContain('Phone 1')
  },
)

it('clears the previous error, restores focus and blocks dismissal during approval', async () => {
  const second = Promise.withResolvers<Response>()
  const network = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('first failure'))
    .mockReturnValueOnce(second.promise)
  vi.stubGlobal('fetch', network)
  const waiting = makeWaiting([request('1', 'Phone 1'), request('2', 'Phone 2')])
  render(prompt(waiting))
  fireEvent.click(button('Allow connection'))
  expect((await screen.findByRole('alert')).textContent).toContain('first failure')
  button('Later').focus()
  fireEvent.click(button('Later'))
  expect(document.activeElement).toBe(screen.getByRole('heading'))
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.click(button('Allow connection'))
  expect(button('Allow connection').disabled).toBe(true)
  expect(cancel()).toBe(false)
  expect(JSON.parse(String(network.mock.calls[1]?.[1]?.body))).toMatchObject({
    action: 'approve',
    id: '2',
    name: 'Phone 2',
    fingerprint: waiting.node.fingerprint,
  })
  second.reject(new Error('second failure'))
  expect((await screen.findByRole('alert')).textContent).toContain('second failure')
})
