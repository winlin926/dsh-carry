import { afterEach, describe, expect, it, vi } from 'vitest'
import { attentionTitle, httpAlertsActive, shouldHeartbeat, stripAttentionTitle } from '../src/boot/entry.js'

function stubWindow(flags: Record<string, string>, isSecureContext: boolean | null = false) {
  vi.stubGlobal('window', {
    isSecureContext: isSecureContext === null ? undefined : isSecureContext,
    localStorage: { getItem: (key: string) => flags[key] ?? null },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('boot HTTP attention alerts', () => {
  it('heartbeats when only the HTTP fallback alert switch is enabled', () => {
    stubWindow({})
    expect(shouldHeartbeat()).toBe(false)
    stubWindow({ 'dsh-rc-http-alerts': '1' })
    expect(shouldHeartbeat()).toBe(true)
    expect(httpAlertsActive()).toBe(true)
  })

  it('only activates HTTP alerts on an insecure origin with the switch on', () => {
    stubWindow({ 'dsh-rc-http-alerts': '1' }, true)
    expect(shouldHeartbeat()).toBe(false)
    expect(httpAlertsActive()).toBe(false)
    stubWindow({ 'dsh-rc-http-alerts': '0' }, false)
    expect(httpAlertsActive()).toBe(false)
    stubWindow({ 'dsh-rc-http-alerts': '1' }, null)
    expect(httpAlertsActive()).toBe(false)
  })

  it('keeps the screen awake locally without asking the gateway for notifications', () => {
    stubWindow({ 'dsh-rc-wakelock': '1' })
    expect(shouldHeartbeat()).toBe(false)
  })

  it('adds, updates and strips the badge without overwriting a title the Host changed', () => {
    expect(attentionTitle('DeepSeek Harness', 2, 'zh')).toBe('● (2) 待确认 · DeepSeek Harness')
    expect(attentionTitle('DeepSeek Harness', 2, 'en')).toBe('● (2) Attention · DeepSeek Harness')
    expect(attentionTitle('', 1, 'zh')).toBe('● (1) 待确认 · DSH')
    expect(attentionTitle('● (2) 待确认 · 旧标题', 3, 'zh')).toBe('● (3) 待确认 · 旧标题')
    expect(attentionTitle('DSH 新标题', 2, 'zh')).toBe('● (2) 待确认 · DSH 新标题')
    expect(attentionTitle('● (2) Attention · New title', 0, 'en')).toBe('New title')
    expect(attentionTitle('DSH 新标题', 0, 'zh')).toBe('DSH 新标题')
    expect(stripAttentionTitle('DeepSeek Harness')).toBe('DeepSeek Harness')
  })

  it('reads storage defensively when localStorage is unavailable', () => {
    vi.stubGlobal('window', {
      isSecureContext: false,
      localStorage: {
        getItem: () => {
          throw new Error('denied')
        },
      },
    })
    expect(shouldHeartbeat()).toBe(false)
    expect(httpAlertsActive()).toBe(false)
  })
})
