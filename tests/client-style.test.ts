import { describe, expect, it } from 'vitest'
import { CSS } from '../src/client/style.js'

describe('client base styles', () => {
  it('gives the hidden attribute priority over component display rules', () => {
    expect(CSS).toMatch(/(?:^|\n)\[hidden\] \{\n {2}display: none !important;\n\}/)
    expect(CSS.match(/\[hidden\]\s*\{\s*display:\s*none\s*!important;/g)).toHaveLength(1)
    expect(CSS).toContain('.dsrc-device-right {\n  display: inline-flex;')
    expect(CSS).toContain('.dsrc-icon-ops:not([hidden])')
  })
})
