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

  it('keeps mobile touch targets at about 44px and lets the Android dialog close rule win', () => {
    expect(CSS).toMatch(/\.dsrc-dialog\.dsrc-android-dialog \.dsrc-close \{[^}]*width: 44px;[^}]*height: 44px;/s)
    expect(CSS).toMatch(/\.dsrc-m-app-close \{[^}]*width: 44px;[^}]*height: 44px;/s)
    expect(CSS).toMatch(/\.dsrc-m-app-download \{[^}]*height: 44px;/s)
    expect(CSS).toMatch(/\.dsrc-m-seg button \{[^}]*height: 44px;[^}]*min-height: 44px;/s)
    expect(CSS).toMatch(/\.dsrc-m-sec-link \{[^}]*min-height: 44px;/s)
    expect(CSS).toMatch(/\.dsrc-mobile-quiet-link \{[^}]*min-height: 44px;/s)
  })
})
