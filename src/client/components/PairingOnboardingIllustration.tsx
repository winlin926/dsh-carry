import * as React from 'react'
import type { ClientLocale } from '../model.js'
import { useText } from './Primitives.js'

interface PairingOnboardingIllustrationProps {
  locale?: ClientLocale
}

type Beat = 1 | 2 | 3

/** Minimal 3-beat zero-state micro-illustration shown when connection is enabled but no device is paired yet. */
export function PairingOnboardingIllustration({ locale }: PairingOnboardingIllustrationProps): React.ReactElement {
  const text = useText(locale)
  const [pin, setPin] = React.useState<Beat | null>(null)
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const scanGradId = `dsrc-ob-scan-grad-${uid}`
  const qrClipId = `dsrc-ob-qr-clip-${uid}`

  const steps: ReadonlyArray<{ beat: Beat; zh: string; en: string; zhTip: string; enTip: string }> = [
    { beat: 1, zh: '手机扫码', en: 'Scan QR', zhTip: '点击定格第 1 步', enTip: 'Click to inspect step 1' },
    { beat: 2, zh: '电脑允许', en: 'Allow on PC', zhTip: '点击定格第 2 步', enTip: 'Click to inspect step 2' },
    { beat: 3, zh: '浏览器续聊', en: 'Chat in Browser', zhTip: '点击定格第 3 步', enTip: 'Click to inspect step 3' },
  ]

  const togglePin = (beat: Beat) => {
    setPin((current) => (current === beat ? null : beat))
  }

  return (
    <section
      className="dsrc-onboard"
      data-onboard="true"
      data-pin={pin ?? undefined}
      aria-label={text('配对引导：手机扫码、电脑允许、浏览器续聊', 'Pairing guide: scan, allow on PC, chat in browser')}
    >
      <svg className="dsrc-onboard-stage" viewBox="0 0 272 132" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={scanGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--rc-accent)" stopOpacity="0" />
            <stop offset="68%" stopColor="var(--rc-accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--rc-accent)" stopOpacity="0.72" />
          </linearGradient>
          <clipPath id={qrClipId}>
            <rect x="20" y="36" width="52" height="52" rx="7" />
          </clipPath>
        </defs>

        {/* Beat 1: Minimal QR card + terracotta scan corners & sweep beam */}
        <g className="ob-qr-group">
          <rect className="dsrc-ob-card" x="16" y="32" width="60" height="60" rx="10" />
          {/* Subtle finder patterns */}
          <rect className="dsrc-ob-ink" x="24" y="40" width="13" height="13" rx="2.5" opacity="0.72" />
          <rect className="dsrc-ob-card-fill" x="27" y="43" width="7" height="7" rx="1.2" />
          <rect className="dsrc-ob-ink" x="29" y="45" width="3" height="3" rx="0.6" opacity="0.72" />

          <rect className="dsrc-ob-ink" x="55" y="40" width="13" height="13" rx="2.5" opacity="0.72" />
          <rect className="dsrc-ob-card-fill" x="58" y="43" width="7" height="7" rx="1.2" />
          <rect className="dsrc-ob-ink" x="60" y="45" width="3" height="3" rx="0.6" opacity="0.72" />

          <rect className="dsrc-ob-ink" x="24" y="71" width="13" height="13" rx="2.5" opacity="0.72" />
          <rect className="dsrc-ob-card-fill" x="27" y="74" width="7" height="7" rx="1.2" />
          <rect className="dsrc-ob-ink" x="29" y="76" width="3" height="3" rx="0.6" opacity="0.72" />

          {/* Quiet QR data modules */}
          <rect className="dsrc-ob-muted" x="42" y="42" width="4" height="4" rx="1" opacity="0.45" />
          <rect className="dsrc-ob-muted" x="48" y="47" width="4" height="4" rx="1" opacity="0.35" />
          <rect className="dsrc-ob-muted" x="41" y="56" width="5" height="5" rx="1" opacity="0.5" />
          <rect className="dsrc-ob-muted" x="50" y="57" width="4" height="4" rx="1" opacity="0.42" />
          <rect className="dsrc-ob-muted" x="58" y="58" width="5" height="5" rx="1" opacity="0.48" />
          <rect className="dsrc-ob-muted" x="43" y="66" width="4" height="4" rx="1" opacity="0.38" />
          <rect className="dsrc-ob-muted" x="52" y="68" width="5" height="5" rx="1" opacity="0.45" />
          <rect className="dsrc-ob-muted" x="61" y="72" width="6" height="4" rx="1" opacity="0.42" />
          <rect className="dsrc-ob-muted" x="44" y="77" width="6" height="5" rx="1" opacity="0.45" />
          <rect className="dsrc-ob-muted" x="55" y="79" width="5" height="5" rx="1" opacity="0.4" />

          {/* Viewfinder corners */}
          <g
            className="ob-scan-corners dsrc-ob-accent-stroke"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 40V32C12 29.8 13.8 28 16 28H24" />
            <path d="M68 28H76C78.2 28 80 29.8 80 32V40" />
            <path d="M12 84V92C12 94.2 13.8 96 16 96H24" />
            <path d="M68 96H76C78.2 96 80 94.2 80 92V84" />
          </g>

          {/* Sweeping terracotta scan beam */}
          <g clipPath={`url(#${qrClipId})`}>
            <g className="ob-scan-beam">
              <rect x="20" y="24" width="52" height="16" fill={`url(#${scanGradId})`} />
              <line
                x1="21"
                y1="40"
                x2="71"
                y2="40"
                className="dsrc-ob-accent-stroke"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </g>
          </g>
        </g>

        {/* Subtle connecting arc */}
        <path
          className="ob-link-arc dsrc-ob-line"
          d="M84 62 C110 46, 152 46, 178 62"
          strokeWidth="1.35"
          strokeLinecap="round"
        />

        {/* Beat 2: Floating desktop approval mini-card with semantic teal check */}
        <g className="ob-allow-card">
          <rect className="dsrc-ob-card" x="92" y="41" width="76" height="42" rx="10" />
          <circle className="dsrc-ob-teal-soft" cx="111" cy="62" r="10" />
          <path
            className="ob-allow-check dsrc-ob-teal-stroke"
            d="M106.5 62.2L109.7 65.4L115.8 58.8"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect className="dsrc-ob-ink" x="127" y="55" width="29" height="4.5" rx="2.25" opacity="0.68" />
          <rect className="dsrc-ob-muted" x="127" y="64" width="21" height="3.5" rx="1.75" opacity="0.42" />
        </g>

        {/* Beat 3: Minimalist phone silhouette + chat bubbles + approval capsule */}
        <g className="ob-phone-group">
          <rect className="dsrc-ob-card" x="186" y="13" width="66" height="106" rx="13" />
          <rect className="dsrc-ob-surface" x="191" y="21" width="56" height="90" rx="8" />
          <rect className="dsrc-ob-muted" x="211" y="16.5" width="16" height="2.4" rx="1.2" opacity="0.45" />

          {/* Incoming message bubble */}
          <g className="ob-chat-1">
            <rect className="dsrc-ob-card" x="196" y="30" width="36" height="16" rx="6" />
            <rect className="dsrc-ob-muted" x="201" y="36.2" width="24" height="3.4" rx="1.7" opacity="0.5" />
          </g>

          {/* Terracotta reply bubble */}
          <g className="ob-chat-2">
            <rect className="dsrc-ob-accent-soft" x="207" y="52" width="35" height="18" rx="6" />
            <rect className="dsrc-ob-ink" x="213" y="57.5" width="22" height="3" rx="1.5" opacity="0.52" />
            <rect className="dsrc-ob-ink" x="219" y="63" width="16" height="2.6" rx="1.3" opacity="0.32" />
          </g>

          {/* Tool approval capsule */}
          <g className="ob-chat-pill">
            <rect className="dsrc-ob-teal-soft" x="196" y="81" width="46" height="20" rx="10" />
            <circle className="dsrc-ob-teal-fill" cx="206" cy="91" r="4.5" opacity="0.9" />
            <path
              className="dsrc-ob-ink-invert-stroke"
              d="M204 91.1L205.5 92.6L208.3 89.6"
              strokeWidth="1.35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <rect className="dsrc-ob-teal-fill" x="215" y="89.2" width="20" height="3.6" rx="1.8" opacity="0.72" />
          </g>
        </g>
      </svg>

      <fieldset className="dsrc-onboard-steps" aria-label={text('配对步骤', 'Pairing steps')}>
        {steps.map((step, index) => {
          const isPinned = pin === step.beat
          return (
            <React.Fragment key={step.beat}>
              {index > 0 ? (
                <span className="dsrc-onboard-sep" aria-hidden="true">
                  ·
                </span>
              ) : null}
              <button
                type="button"
                className={isPinned ? 'dsrc-onboard-step is-pinned' : 'dsrc-onboard-step'}
                data-beat={step.beat}
                aria-pressed={isPinned}
                title={
                  isPinned
                    ? text('再次点击恢复自动轮播', 'Click again to resume auto-play')
                    : text(step.zhTip, step.enTip)
                }
                onClick={() => togglePin(step.beat)}
              >
                <span className="dsrc-onboard-num">{step.beat}</span>
                <span>{text(step.zh, step.en)}</span>
              </button>
            </React.Fragment>
          )
        })}
      </fieldset>
      <span className="dsrc-onboard-note">
        {text('无需安装 App，配对后设备会显示在这里', 'No app required · paired devices appear here')}
      </span>
    </section>
  )
}
