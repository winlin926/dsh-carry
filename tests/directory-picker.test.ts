// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installDirectoryPicker } from '../src/boot/directory-picker.js'
import PICKER_CSS from '../src/boot/directory-picker-style.css?carry-inline'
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

const BASE = '#dsh-rc-dir-picker {\n  color-scheme: light dark;'
const SYSTEM_DARK = '@media (prefers-color-scheme: dark) {\n  #dsh-rc-dir-picker {\n    color-scheme: dark;'
const HOST_DARK =
  ':is(body[data-ds-dark-theme], html[data-ds-theme-source="dark"], [data-theme="dark"], .dark) #dsh-rc-dir-picker {'
const HOST_LIGHT = ':is(html[data-ds-theme-source="light"], [data-theme="light"]) #dsh-rc-dir-picker {'

describe('directory picker theme palette', () => {
  const palette = (selector: string) => {
    const start = PICKER_CSS.indexOf(selector)
    expect(start, selector).toBeGreaterThanOrEqual(0)
    const open = PICKER_CSS.indexOf('{', start)
    const declarations = PICKER_CSS.slice(open + 1, PICKER_CSS.indexOf('}', open))
    return new Map(
      Array.from(declarations.matchAll(/(--dp-[a-z-]+|color-scheme)\s*:\s*([^;]+);/g), (match) => [
        match[1]!,
        match[2]!.trim(),
      ]),
    )
  }
  const base = palette(BASE)
  const systemDark = palette(SYSTEM_DARK)
  const hostDark = palette(HOST_DARK)
  const hostLight = palette(HOST_LIGHT)

  it('follows the real DSH theme markers and lets explicit light beat the dark system fallback', () => {
    expect(hostDark.get('color-scheme')).toBe('dark')
    expect(hostLight.get('color-scheme')).toBe('light')
    expect(PICKER_CSS.indexOf(HOST_DARK)).toBeGreaterThan(PICKER_CSS.indexOf(SYSTEM_DARK))
    expect(PICKER_CSS.indexOf(HOST_LIGHT)).toBeGreaterThan(PICKER_CSS.indexOf(HOST_DARK))
  })

  it('overrides every palette token in both directions instead of mixing dark leftovers into light', () => {
    const tokens = [...base.keys()].sort()
    expect(tokens).toEqual(
      expect.arrayContaining(['--dp-primary-bg', '--dp-folder-ink', '--dp-ink', '--dp-line-strong']),
    )
    expect([...systemDark.keys()].sort()).toEqual(tokens)
    expect([...hostDark.keys()].sort()).toEqual(tokens)
    expect([...hostLight.keys()].sort()).toEqual(tokens)
    expect(hostLight.get('--dp-primary-bg')).toBe('#111318')
    expect(hostDark.get('--dp-primary-bg')).toBe('#f4f5f7')
    expect(hostLight.get('--dp-folder-ink')).not.toBe(hostDark.get('--dp-folder-ink'))
  })
})
