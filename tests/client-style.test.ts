import { describe, expect, it } from 'vitest'
import { CSS } from '../src/client/style.js'

describe('client base styles', () => {
  it('gives the hidden attribute priority over component display rules', () => {
    expect(CSS).toMatch(/(?:^|\n)\[hidden\] \{\n {2}display: none !important;\n\}/)
    expect(CSS.match(/\[hidden\]\s*\{\s*display:\s*none\s*!important;/g)).toHaveLength(1)
    expect(CSS).toContain('.dsrc-device-right {\n  display: inline-flex;')
    expect(CSS).toContain('.dsrc-icon-ops:not([hidden])')
  })

  it('keeps update controls and external links in the shared meta footer', () => {
    expect(CSS).not.toContain('.dsrc-head-link')
    expect(CSS).not.toContain('.dsrc-version')
    expect(CSS).toMatch(/\.dsrc-ver-bare \{[^}]*font-size: 12px;/)
    expect(CSS).toMatch(/\.dsrc-ver-bare::before \{[^}]*width: 6px;[^}]*background: var\(--rc-accent\);/)
    expect(CSS).toMatch(
      /\.dsrc-meta-footer \{\n {2}display: flex;\n {2}align-items: center;\n {2}justify-content: space-between;\n {2}flex-wrap: wrap;\n {2}gap: 8px 12px;\n {2}margin-top: 14px;\n {2}padding: 2px 2px 0;\n {2}font-size: 12px;\n {2}color: var\(--rc-muted\);\n\}/,
    )
    expect(CSS).toMatch(/\.dsrc-meta-ver,\n\.dsrc-meta-links a \{[^}]*opacity: \.72;/)
    expect(CSS).toMatch(
      /\.dsrc-meta-ver:hover:not\(:disabled\),\n\.dsrc-meta-links a:hover \{\n {2}color: var\(--rc-ink\);\n {2}opacity: 1;\n\}/,
    )
    expect(CSS).toMatch(/\.dsrc-meta-ver svg,\n\.dsrc-meta-links a svg \{\n {2}width: 13px;\n {2}height: 13px;/)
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
