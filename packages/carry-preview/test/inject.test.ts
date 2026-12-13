import { expect, it } from 'vitest'
import { injectOverlay } from '../src/inject.js'

it('injects into the head and adds a cover viewport', () => {
  const html = injectOverlay('<html><head><title>t</title></head><body><h1>hi</h1></body></html>')
  expect(html).toBe(
    '<html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
      '<script src="/_carry_/overlay.js" data-carry-preview="1"></script><title>t</title></head>' +
      '<body><h1>hi</h1></body></html>',
  )
})

it('keeps an existing viewport tag', () => {
  const html = injectOverlay('<html><head><meta name="viewport" content="width=device-width"></head><body></body></html>')
  expect(html.match(/name="viewport"/g)?.length).toBe(1)
  expect(html).toContain('data-carry-preview')
})

it('leaves a document without a head alone', () => {
  expect(injectOverlay('<div>fragment</div>')).toBe('<div>fragment</div>')
})

it('is idempotent', () => {
  const once = injectOverlay('<html><head></head><body></body></html>')
  expect(injectOverlay(once)).toBe(once)
})
