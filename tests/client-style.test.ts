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

  it('keeps the desktop panel white and gives both tabs the same collapsed height', () => {
    expect(CSS).toContain('--rc-paper: var(--dsw-alias-bg-layer-2,#ffffff);')
    expect(CSS).toContain('--rc-frame-bg: var(--dsw-alias-bg-base,#ffffff);')
    expect(CSS).not.toContain('--rc-frame-bg: #f4f3ee;')
    expect(CSS).not.toMatch(/(?:^|\s)(?:max-)?height: 416px;/)
    expect(CSS).toMatch(/\.dsrc-unified-home \{[^}]*overflow: visible;/)
    expect(CSS).toMatch(/\.dsrc-device-list \{[^}]*overflow-y: auto;/)
    expect(CSS).toMatch(
      /@container \(min-width:611px\) \{[\s\S]*?\.dsrc-desktop \.dsrc-unified-home \{[^}]*min-height: 416px;[\s\S]*?\.dsrc-desktop \.dsrc-net-panel \{[\s\S]*?min-height: 416px;/,
    )
  })

  it('renders the keep-awake switch as a compact green pill with a round thumb', () => {
    expect(CSS).toMatch(
      /\.dsrc-host-awake \.dsrc-switch \{[^}]*width: 32px;[^}]*height: 18px;[^}]*border-radius: 999px;/s,
    )
    expect(CSS).toMatch(
      /\.dsrc-host-awake \.dsrc-switch::after \{[^}]*width: 14px;[^}]*height: 14px;[^}]*border-radius: 999px;/s,
    )
    expect(CSS).toMatch(/input:checked\+\.dsrc-switch::after \{[^}]*transform: translateX\(14px\);/s)
  })

  it('keeps the mobile root width inside embedded settings containers', () => {
    expect(CSS).toMatch(/\.dsrc,\n\.dsrc \* \{\n {2}box-sizing: border-box;\n\}/)
    expect(CSS).toMatch(/\.dsrc-mobile-root:not\([^)]*\) \{[^}]*padding: 14px;/s)
  })

  it('keeps the mobile title group compact and gives the GitHub link a 36px touch target with a 16px icon', () => {
    expect(CSS).toMatch(/\.dsrc-m-title-group \{[^}]*display: flex;[^}]*align-items: center;[^}]*min-width: 0;/s)
    expect(CSS).toMatch(/\.dsrc-m-head h2 \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/s)
    expect(CSS).toMatch(/\.dsrc-m-gh-btn \{[^}]*min-width: 36px;[^}]*min-height: 36px;/s)
    expect(CSS).toMatch(/\.dsrc-m-gh-btn svg \{[^}]*width: 16px;[^}]*height: 16px;/s)
    expect(CSS).toMatch(/\.dsrc-m-status-pill \{[^}]*flex: none;/s)
  })
})
