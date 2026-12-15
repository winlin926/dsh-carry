import { describe, expect, it } from 'vitest'
import { CSS } from '../src/client/style.js'

describe('client base styles', () => {
  it('gives the hidden attribute priority over component display rules', () => {
    expect(CSS).toMatch(/(?:^|\n)\[hidden\] \{\n {2}display: none !important;\n\}/)
    expect(CSS.match(/\[hidden\]\s*\{\s*display:\s*none\s*!important;/g)).toHaveLength(1)
    expect(CSS).toContain('.dsrc-device-right {\n  display: inline-flex;')
    expect(CSS).toContain('.dsrc-icon-ops:not([hidden])')
  })

  it('keeps the compact version styles without the retired header links', () => {
    expect(CSS).not.toContain('.dsrc-head-link')
    expect(CSS).not.toContain('.dsrc-version')
    expect(CSS).toMatch(/\.dsrc-ver-bare \{[^}]*font-size: 12px;/)
    expect(CSS).toMatch(/\.dsrc-ver-bare::before \{[^}]*width: 6px;[^}]*background: var\(--rc-accent\);/)
    expect(CSS).not.toContain('.dsrc-meta-footer')
    expect(CSS).not.toContain('.dsrc-meta-ver')
    expect(CSS).not.toContain('.dsrc-meta-links')
    expect(CSS).toContain('padding: 0 var(--rc-inset) 18px;')
  })

  it('defines reduced-motion static states and token-based colors for pairing onboarding', () => {
    expect(CSS).toContain('.dsrc-onboard')
    expect(CSS).toContain('cubic-bezier(.22,1,.36,1)')
    expect(CSS).toContain('.dsrc-onboard:not([data-pin]) .ob-scan-beam { opacity: 0; }')
    expect(CSS).toContain('.dsrc-onboard:not([data-pin]) .ob-allow-card { opacity: 1; transform: none; }')
    expect(CSS).toContain('.dsrc-onboard:not([data-pin]) .ob-chat-pill { opacity: 1; transform: none; }')
  })
})
