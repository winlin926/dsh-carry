// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { installDirectoryPicker } from '../src/boot/directory-picker.js'
import type { HostDirectoryListing } from '../src/shared/manage-contract.js'

const listing = (path: string): HostDirectoryListing => ({
  path,
  home: '/',
  separator: '/',
  parentPath: path === '/' ? null : '/',
  crumbs: [],
  quickLinks: [],
  drives: [],
  entries: ['one', 'two', '.hidden'].map((name) => ({ name, path: `/${name}`, hidden: name.startsWith('.') })),
  truncated: false,
})
function install(fetch: typeof globalThis.fetch) {
  const globals: { __DSH_DIRECTORY_PICKER__?: { pick: () => Promise<string | null> } } = {}
  installDirectoryPicker({ globals, routedFetch: fetch, language: 'en', say: (_zh, en) => en })
  return globals.__DSH_DIRECTORY_PICKER__!.pick
}
const button = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!
const rows = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.dsh-rc-dp-row'))
afterEach(() => {
  button('[data-action="close"]')?.click()
  document.body.replaceChildren()
})

it('shares one picker, ignores a late cancelled listing and confirms only the latest folder', async () => {
  const one = Promise.withResolvers<Response>()
  const two = Promise.withResolvers<Response>()
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(listing('/')))
    .mockReturnValueOnce(one.promise)
    .mockReturnValueOnce(two.promise)
  const pick = install(fetch)
  const selected = pick()
  expect(pick()).toBe(selected)
  await vi.waitFor(() => expect(rows()).toHaveLength(2))
  button('.dsh-rc-dp-hidden-btn').click()
  expect(rows()).toHaveLength(3)
  rows()[0]!.click()
  rows()[1]!.click()
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
  two.resolve(Response.json(listing('/two')))
  one.resolve(Response.json(listing('/one')))
  await new Promise((resolve) => setTimeout(resolve, 0))
  button('.dsh-rc-dp-select').click()
  expect(await selected).toBe('/two')
  expect(document.querySelector('#dsh-rc-dir-picker')).toBeNull()
})

it('retries a failed read and cancels a pending request without leaving focus behind', async () => {
  const opener = document.body.appendChild(document.createElement('button'))
  opener.focus()
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ localized: { en: 'Offline' } }, { status: 503 }))
    .mockImplementationOnce(() => new Promise(() => {}))
  const selected = install(fetch)()
  await vi.waitFor(() => expect(document.body.textContent).toContain('Offline'))
  button('.dsh-rc-dp-state-btn').click()
  button('.dsh-rc-dp-cancel').click()
  expect(await selected).toBeNull()
  expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
  expect(document.activeElement).toBe(opener)
})

it('creates a folder once and navigates to the canonical path from the host', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json(listing('/')))
    .mockResolvedValueOnce(Response.json({ name: 'Work', path: '/Work' }))
    .mockResolvedValueOnce(Response.json(listing('/Work')))
  const selected = install(fetch)()
  await vi.waitFor(() => expect(rows()).toHaveLength(2))
  button('[data-action="new-folder"]').click()
  document.querySelector<HTMLInputElement>('.dsh-rc-dp-create-input')!.value = ' Work '
  const form = document.querySelector('form.dsh-rc-dp-create-form')!
  for (let i = 0; i < 2; i++) form.dispatchEvent(new Event('submit', { cancelable: true }))
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
    action: 'createHostDirectory',
    path: '/',
    name: 'Work',
  })
  button('.dsh-rc-dp-select').click()
  expect(await selected).toBe('/Work')
})
