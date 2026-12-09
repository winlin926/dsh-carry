export const tokens = `
/* Theme: read the Host aliases with light fallbacks; dialogs carry the same variables so nothing shows the page through them. */
.dsrc,
.dsrc-dialog,
.dsrc-confirm-dialog {
  color-scheme: light dark;
  --rc-ink: var(--dsw-alias-label-primary,#282b3a);
  --rc-muted: var(--dsw-alias-label-secondary,#6c7080);
  --rc-line: var(--dsw-alias-border-l2,#dfe2ea);
  --rc-paper: var(--dsw-alias-background-primary,#fff);
  --rc-hairline: color-mix(in srgb,var(--rc-line) 55%,transparent);
  --rc-fill: color-mix(in srgb,var(--rc-ink) 5%,transparent);
  --rc-accent: #D97757;
  --rc-accent-ink: #fff;
  --rc-indigo: #4c5cc5;
  --rc-teal: #157d75;
  --rc-violet: #7050c8;
  --rc-warm: #a75d19;
  --rc-slate: #5d6b7a;
  --rc-danger: var(--dsw-alias-color-error,#B34337);
  --rc-success: var(--dsw-alias-color-success,#177654);
  --rc-warning: var(--rc-warm);
  --rc-indigo-soft: color-mix(in srgb,var(--rc-indigo) 8%,var(--rc-paper));
  --rc-teal-soft: color-mix(in srgb,var(--rc-teal) 6%,var(--rc-paper));
  --rc-violet-soft: color-mix(in srgb,var(--rc-violet) 8%,var(--rc-paper));
  --rc-warm-soft: color-mix(in srgb,var(--rc-warm) 7%,var(--rc-paper));
}

@media (prefers-color-scheme: dark) {
  .dsrc,
  .dsrc-dialog,
  .dsrc-confirm-dialog {
    color-scheme: dark;
    --rc-ink: var(--dsw-alias-label-primary,#eeedf4);
    --rc-muted: var(--dsw-alias-label-secondary,#adaeba);
    --rc-line: var(--dsw-alias-border-l2,#414451);
    --rc-paper: var(--dsw-alias-background-primary,#292b33);
    --rc-hairline: color-mix(in srgb,var(--rc-line) 62%,transparent);
    --rc-fill: color-mix(in srgb,var(--rc-ink) 7%,transparent);
    --rc-indigo: #a8b4ff;
    --rc-teal: #78cec0;
    --rc-violet: #b7a5f5;
    --rc-warm: #e4ae75;
    --rc-slate: #9aa7b4;
    --rc-danger: var(--dsw-alias-color-error,#EF9181);
    --rc-success: var(--dsw-alias-color-success,#83d2a6);
  }
}

[data-theme="dark"] .dsrc,
[data-theme="dark"] .dsrc-dialog,
[data-theme="dark"] .dsrc-confirm-dialog,
.dark .dsrc,
.dark .dsrc-dialog,
.dark .dsrc-confirm-dialog,
:root[data-theme="dark"] .dsrc,
:root[data-theme="dark"] .dsrc-dialog,
:root[data-theme="dark"] .dsrc-confirm-dialog,
:root.dark .dsrc,
:root.dark .dsrc-dialog,
:root.dark .dsrc-confirm-dialog {
  color-scheme: dark;
  --rc-ink: var(--dsw-alias-label-primary,#eeedf4);
  --rc-muted: var(--dsw-alias-label-secondary,#adaeba);
  --rc-line: var(--dsw-alias-border-l2,#414451);
  --rc-paper: var(--dsw-alias-background-primary,#292b33);
  --rc-hairline: color-mix(in srgb,var(--rc-line) 62%,transparent);
  --rc-fill: color-mix(in srgb,var(--rc-ink) 7%,transparent);
  --rc-indigo: #a8b4ff;
  --rc-teal: #78cec0;
  --rc-violet: #b7a5f5;
  --rc-warm: #e4ae75;
  --rc-slate: #9aa7b4;
  --rc-danger: var(--dsw-alias-color-error,#EF9181);
  --rc-success: var(--dsw-alias-color-success,#83d2a6);
}

[data-theme="dark"] .dsrc-hero-qr-box,
.dark .dsrc-hero-qr-box,
:root[data-theme="dark"] .dsrc-hero-qr-box,
:root.dark .dsrc-hero-qr-box {
  border-color: #4a4e5c;
}

[data-theme="light"] .dsrc,
[data-theme="light"] .dsrc-dialog,
[data-theme="light"] .dsrc-confirm-dialog,
:root[data-theme="light"] .dsrc,
:root[data-theme="light"] .dsrc-dialog,
:root[data-theme="light"] .dsrc-confirm-dialog {
  color-scheme: light;
  --rc-ink: var(--dsw-alias-label-primary,#282b3a);
  --rc-muted: var(--dsw-alias-label-secondary,#6c7080);
  --rc-line: var(--dsw-alias-border-l2,#dfe2ea);
  --rc-paper: var(--dsw-alias-background-primary,#fff);
  --rc-hairline: color-mix(in srgb,var(--rc-line) 55%,transparent);
  --rc-fill: color-mix(in srgb,var(--rc-ink) 5%,transparent);
  --rc-indigo: #4c5cc5;
  --rc-teal: #157d75;
  --rc-violet: #7050c8;
  --rc-warm: #a75d19;
  --rc-slate: #5d6b7a;
  --rc-danger: var(--dsw-alias-color-error,#B34337);
  --rc-success: var(--dsw-alias-color-success,#177654);
}

.dsrc {
  container-type: inline-size;
  color: var(--rc-ink);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.55;
  width: 100%;
  min-width: 0;
  max-width: 960px;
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
  font-size: 14px;
  line-height: 1.5;
  font-weight: 650;
}

.dsrc button,
.dsrc input,
.dsrc select,
.dsrc textarea {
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
.dsrc a:focus-visible {
  outline: 2px solid var(--rc-accent);
  outline-offset: 3px;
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
  padding-right: 42px;
}

.dsrc-sub {
  font-size: 12px;
  color: var(--rc-muted);
  margin-top: 3px !important;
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
}

.dsrc-dot {
  width: 6px;
  height: 6px;
  flex: none;
  background: currentColor;
  border-radius: 50%;
}

.dsrc-badge[data-state=ready] {
  border-color: color-mix(in srgb,var(--rc-teal) 28%,transparent);
  background: color-mix(in srgb,var(--rc-teal) 9%,transparent);
  color: var(--rc-teal);
}

.dsrc-badge[data-state=busy] {
  border-color: color-mix(in srgb,var(--rc-indigo) 26%,transparent);
  background: var(--rc-indigo-soft);
  color: var(--rc-indigo);
}

.dsrc-badge[data-state=busy] .dsrc-dot {
  animation: dsrc-pulse 1.4s ease-in-out infinite;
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

/* header tabs: a compact segmented control that hugs the header, computer only */
.dsrc-tabs {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  margin-top: 10px;
  padding: 3px;
  border: 1px solid var(--rc-line);
  border-radius: 10px;
  background: var(--rc-fill);
}

.dsrc-tab {
  appearance: none;
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  padding: 5px 12px;
  font-size: 12.5px;
  font-weight: 500;
  border-radius: 7px;
  transition: color .14s,background .14s,box-shadow .14s;
}

.dsrc-tab:hover {
  color: var(--rc-ink);
}

.dsrc-tab[aria-selected=true] {
  color: var(--rc-ink);
  font-weight: 650;
  background: var(--rc-paper);
  box-shadow: 0 1px 3px rgba(32,43,74,.12);
}

.dsrc-tab-pill {
  font-size: 10px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--rc-fill);
  color: var(--rc-muted);
  font-weight: 500;
}

.dsrc-tab-pill[data-tone=ok] {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
}

.dsrc-tab-pill[data-tone=warn] {
  background: var(--rc-warm-soft);
  color: var(--rc-warm);
}
`
