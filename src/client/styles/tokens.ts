const light = `
  --rc-ink: var(--dsw-alias-label-primary,#1b1e2b);
  --rc-muted: var(--dsw-alias-label-secondary,#666c7e);
  --rc-line: var(--dsw-alias-border-l2,#e4e7ef);
  --rc-paper: var(--dsw-alias-background-primary,#ffffff);
  --rc-frame-bg: #f6f6f8;
  --rc-dialog-border: rgba(0,0,0,.06);
  --rc-sheet-shadow: 0 1px 3px rgba(16,20,32,.04),0 6px 24px rgba(16,20,32,.04);
  --rc-popover-shadow: 0 12px 34px rgba(0,0,0,.14),0 0 0 1px color-mix(in srgb,var(--rc-ink) 7%,transparent);
  --rc-hint-bg: color-mix(in srgb,#181a24 92%,transparent);
  --rc-hint-border: transparent;
  --rc-hairline: color-mix(in srgb,var(--rc-line) 80%,transparent);
  --rc-fill: color-mix(in srgb,var(--rc-ink) 4.5%,transparent);
  --rc-accent-text: #b84d2c;
  --rc-indigo: #4f5fc7;
  --rc-teal: #16845c;
  --rc-violet: #7050c8;
  --rc-warm: #a75d19;
  --rc-slate: #5d6b7a;
  --rc-danger: var(--dsw-alias-color-error,#B34337);
  --rc-success: var(--dsw-alias-color-success,#177654);
  --rc-warning: var(--rc-warm);
  --rc-indigo-soft: color-mix(in srgb,var(--rc-indigo) 8%,var(--rc-paper));
  --rc-teal-soft: color-mix(in srgb,var(--rc-teal) 8%,var(--rc-paper));
  --rc-violet-soft: color-mix(in srgb,var(--rc-violet) 8%,var(--rc-paper));
  --rc-warm-soft: color-mix(in srgb,var(--rc-warm) 7%,var(--rc-paper));
`

const dark = `
  --rc-ink: var(--dsw-alias-label-primary,#f0f1f6);
  --rc-muted: var(--dsw-alias-label-secondary,#9ea3b4);
  --rc-line: var(--dsw-alias-border-l2,#343744);
  --rc-paper: var(--dsw-alias-background-primary,#21232c);
  --rc-accent-text: #f3a385;
  --rc-frame-bg: #15161c;
  --rc-dialog-border: rgba(255,255,255,.08);
  --rc-sheet-shadow: 0 2px 18px rgba(0,0,0,.28);
  --rc-popover-shadow: 0 14px 36px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.09);
  --rc-hint-bg: color-mix(in srgb,#3a3d4d 96%,transparent);
  --rc-hint-border: rgba(255,255,255,.1);
  --rc-hairline: color-mix(in srgb,var(--rc-line) 92%,transparent);
  --rc-fill: color-mix(in srgb,var(--rc-ink) 6%,transparent);
  --rc-indigo: #a8b4ff;
  --rc-teal: #52c997;
  --rc-violet: #b7a5f5;
  --rc-warm: #e4ae75;
  --rc-slate: #9aa7b4;
  --rc-danger: var(--dsw-alias-color-error,#EF9181);
  --rc-success: var(--dsw-alias-color-success,#83d2a6);
  --rc-indigo-soft: color-mix(in srgb,var(--rc-indigo) 10%,var(--rc-paper));
  --rc-teal-soft: color-mix(in srgb,var(--rc-teal) 10%,var(--rc-paper));
  --rc-violet-soft: color-mix(in srgb,var(--rc-violet) 10%,var(--rc-paper));
  --rc-warm-soft: color-mix(in srgb,var(--rc-warm) 10%,var(--rc-paper));
`

export const tokens = `
.dsrc,
.dsrc-dialog,
.dsrc-confirm-dialog {
  color-scheme: light dark;
  --rc-accent: #d97757;
  --rc-action: #c45836;
  --rc-accent-ink: #fff;
  --rc-toast-bg: #34312f;
  ${light}
}

@media (prefers-color-scheme: dark) {
  .dsrc, .dsrc-dialog, .dsrc-confirm-dialog {
    color-scheme: dark;
    ${dark}
  }
}

:is([data-theme="dark"],.dark) :is(.dsrc,.dsrc-dialog,.dsrc-confirm-dialog) {
  color-scheme: dark;
  ${dark}
}

[data-theme="light"] :is(.dsrc,.dsrc-dialog,.dsrc-confirm-dialog) {
  color-scheme: light;
  ${light}
}

.dsrc {
  position: relative;
  container-type: inline-size;
  color: var(--rc-ink);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.55;
  width: 100%;
  min-width: 0;
  max-width: 780px;
  margin: 0 auto;
}

.dsrc * {
  box-sizing: border-box;
}

.dsrc h2,
.dsrc h3,
.dsrc p {
  margin: 0;
}

.dsrc h2 {
  font-size: 20px;
  line-height: 1.4;
  font-weight: 650;
  letter-spacing: -.015em;
}

.dsrc h3 {
  font-size: 14.5px;
  line-height: 1.5;
  font-weight: 650;
  letter-spacing: -.01em;
}

.dsrc :where(button,input,select,textarea) {
  font: inherit;
  color: inherit;
}

.dsrc button {
  cursor: pointer;
}

.dsrc button:disabled {
  cursor: not-allowed;
  opacity: .45;
}

.dsrc button:focus-visible,
.dsrc input:focus-visible,
.dsrc textarea:focus-visible,
.dsrc summary:focus-visible,
.dsrc a:focus-visible,
.dsrc [role="button"]:focus-visible {
  outline: 2px solid var(--rc-accent);
  outline-offset: 2px;
}

.dsrc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  min-width: 0;
  margin-bottom: 4px;
}

.dsrc-dialog .dsrc-head {
  padding-right: 44px;
}

.dsrc-head-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}

.dsrc-sub {
  font-size: 12px;
  color: var(--rc-muted);
  margin-top: 3px !important;
  flex-basis: 100%;
}

.dsrc-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: none;
  border: 1px solid var(--rc-line);
  border-radius: 999px;
  background: var(--rc-fill);
  padding: 3px 10px;
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 20px;
  white-space: nowrap;
  transition: background .2s ease,color .2s ease,border-color .2s ease,filter .15s ease;
}

.dsrc-dot {
  width: 6px;
  height: 6px;
  flex: none;
  background: currentColor;
  border-radius: 50%;
}

.dsrc-badge[data-state=ready] {
  border-color: color-mix(in srgb,var(--rc-teal) 36%,transparent);
  background: color-mix(in srgb,var(--rc-teal) 15%,transparent);
  color: var(--rc-teal);
  font-weight: 550;
}

.dsrc-badge[data-state=busy] {
  border-color: color-mix(in srgb,var(--rc-indigo) 26%,transparent);
  background: var(--rc-indigo-soft);
  color: var(--rc-indigo);
}

.dsrc-badge[data-state=busy] .dsrc-dot {
  animation: dsrc-pulse 1.1s ease-in-out infinite;
}

.dsrc-badge[data-state=blocked] {
  border-color: color-mix(in srgb,var(--rc-warm) 30%,transparent);
  background: var(--rc-warm-soft);
  color: var(--rc-warm);
}

.dsrc-badge[data-state=error] {
  border-color: color-mix(in srgb,var(--rc-danger) 30%,transparent);
  background: color-mix(in srgb,var(--rc-danger) 8%,transparent);
  color: var(--rc-danger);
}

.dsrc-surface {
  display: block;
  min-width: 0;
  border: 1px solid var(--rc-line);
  border-radius: 13px;
  padding: 15px;
  background: var(--rc-paper);
}

.dsrc-tabpanel-anim {
  animation: dsrc-fade-slide .22s cubic-bezier(.22,1,.36,1);
}

@keyframes dsrc-fade-slide {
  from {
    opacity: 0;
    transform: translateY(5px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* Floating auto-dismiss toast (zero layout shift) */
.dsrc-toast {
  position: absolute;
  top: 48px;
  overflow-wrap: anywhere;
  width: max-content;
  left: 50%;
  transform: translateX(-50%) translateY(-6px);
  z-index: 30;
  max-width: calc(100% - 32px);
  padding: 7px 14px;
  border-radius: 8px;
  background: var(--rc-toast-bg);
  color: #ffffff;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.45;
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity .2s ease,transform .2s cubic-bezier(.22,1,.36,1),visibility .2s ease;
  text-align: center;
}

.dsrc-toast.is-open {
  opacity: 1;
  visibility: visible;
  transform: translateX(-50%) translateY(0);
}

.dsrc-net-hero > .dsrc-actions,
.dsrc-drawer-line,
.dsrc-device-card .dsrc-card-head,
.dsrc-net-row[data-hint] {
  position: relative;
}

.dsrc [data-hint]::after {
  content: attr(data-hint);
  position: absolute;
  left: 0;
  bottom: calc(100% + 7px);
  z-index: 40;
  width: max-content;
  box-sizing: border-box;
  max-width: min(280px,100%);
  overflow-wrap: anywhere;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--rc-hint-bg);
  border: 1px solid var(--rc-hint-border);
  color: #f4f5f8;
  font-size: 11.5px;
  font-weight: 450;
  line-height: 1.45;
  white-space: normal;
  box-shadow: 0 8px 22px rgba(15,18,30,.22);
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transform: translateY(3px);
  transition: opacity .16s ease,transform .16s ease,visibility .16s ease;
}

.dsrc [data-hint]:hover::after,
.dsrc [data-hint]:focus-visible::after {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
  transition-delay: .22s;
}

.dsrc .dsrc-net-hero [data-hint]::after {
  top: calc(100% + 7px);
  bottom: auto;
  transform: translateY(-3px);
}

.dsrc .dsrc-net-hero [data-hint]:hover::after,
.dsrc .dsrc-net-hero [data-hint]:focus-visible::after {
  transform: translateY(0);
}

.dsrc .dsrc-actions [data-hint]::after,
.dsrc .dsrc-fp-toggle[data-hint]::after {
  left: auto;
  right: 0;
}

.dsrc .dsrc-net-row[data-hint]::after {
  left: 18px;
  max-width: min(280px,calc(100% - 36px));
  bottom: calc(100% - 4px);
}
`
