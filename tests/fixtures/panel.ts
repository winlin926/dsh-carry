import { cleanup, screen } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import type { ClientLocale } from '../../src/client/model.js'

// jsdom has the dialog element but lacks its modal methods.
const dialog = HTMLDialogElement.prototype
dialog.showModal ??= function () {
  this.open = true
}
dialog.close ??= function () {
  this.open = false
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

export function locale(language: 'zh' | 'en'): ClientLocale {
  return { resolveText: (pair) => pair[language], getSnapshot: () => ({ revision: 1 }), subscribe: () => () => {} }
}
export const en = locale('en')
export const zh = locale('zh')
export const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })

export function action(name: string) {
  const element = document.querySelector<HTMLButtonElement | HTMLInputElement>(`[data-action="${name}"]`)
  if (!element) throw new Error(`Missing action: ${name}`)
  return element
}

export function transport(fetch: typeof globalThis.fetch) {
  vi.stubGlobal('__DSH_TRANSPORT__', { fetch })
}
