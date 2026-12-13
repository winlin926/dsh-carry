import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Store } from '../src/store.js'
import type { FeedbackRecord } from '../src/types.js'

function record(id: string): FeedbackRecord {
  return {
    type: 'feedback',
    id,
    at: Date.now(),
    url: '/',
    note: 'note ' + id,
    target: { selector: '#a', tag: 'div', classes: [], text: '', outerHTML: '' },
    rect: { x: 0, y: 0, w: 10, h: 10 },
    viewport: { w: 390, h: 844, dpr: 3, safeArea: { t: 0, r: 0, b: 34, l: 0 }, viewportFit: true },
    console: [],
    network: [],
    ua: 'test',
  }
}

it('round-trips feedback and acks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'carry-store-'))
  const store = new Store(dir)
  store.append(record('a'))
  store.append(record('b'))
  expect(store.feedback().items.map((item) => item.id)).toEqual(['a', 'b'])
  store.ack('a')
  const { items, resolved } = store.feedback()
  expect(items.length).toBe(2)
  expect(resolved.has('a')).toBe(true)
  expect(readFileSync(store.eventsPath, 'utf8').trim().split('\n').length).toBe(3)
})

it('skips a torn line instead of failing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'carry-store-'))
  const store = new Store(dir)
  writeFileSync(store.eventsPath, JSON.stringify(record('a')) + '\n{ broken\n')
  expect(store.readAll().map((item) => (item as FeedbackRecord).id)).toEqual(['a'])
})

it('keeps the gitignore marker with the log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'carry-store-'))
  const store = new Store(dir)
  store.append(record('a'))
  expect(readFileSync(join(dir, '.gitignore'), 'utf8').trim()).toBe('*')
})
