export const responsive = `
.dsrc-entry {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 0;
  color: inherit;
  background: transparent;
  border-radius: 8px;
  padding: 8px;
  min-width: 36px;
  min-height: 36px;
  font: inherit;
  cursor: pointer;
  position: relative;
  flex: none;
}

.dsrc-entry:hover {
  background: #77736c15;
}

.dsrc-entry-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--rc-accent,#D97757);
  box-shadow: 0 0 0 2px var(--dsw-alias-background-primary,#fff);
}

.dsrc-entry svg {
  width: 18px;
  height: 18px;
}

.dsrc-dialog {
  box-sizing: border-box;
  border: 1px solid var(--rc-dialog-border);
  background: var(--rc-frame-bg,#f5f5f7);
  color: var(--rc-ink);
  border-radius: 18px;
  --rc-top: 22px;
  --rc-inset: 24px;
  padding: var(--rc-top) var(--rc-inset) var(--rc-inset);
  width: min(780px,calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  overflow: auto;
  font: 13px/1.55 var(--dsh-font-family,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);
  box-shadow: 0 24px 80px #00000038;
}

.dsrc-dialog::backdrop {
  background: rgba(20,24,38,.44);
  backdrop-filter: blur(4px);
}

.dsrc-close {
  position: absolute;
  top: 24px;
  right: 21px;
  z-index: 2;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
}

.dsrc-close:focus-visible {
  outline: 2px solid var(--rc-accent);
  outline-offset: 1px;
}

.dsrc-close:hover {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-dialog.dsrc-prompt {
  width: min(400px,calc(100vw - 32px));
  background: var(--rc-paper);
}

.dsrc-prompt-device {
  font-size: 15px;
  font-weight: 600;
  margin-top: 12px !important;
}

.dsrc-prompt-actions {
  justify-content: flex-end;
  margin-top: 18px;
}

@keyframes dsrc-spin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes dsrc-pulse {
  50% {
    opacity: .35;
  }
}

@container (max-width:712px) {
  .dsrc-tab { padding-inline: 10px; }
  .dsrc-unified-home { grid-template-columns: 232px minmax(0,1fr); }
  .dsrc-unified-left { padding: 18px 14px; }
  .dsrc-unified-right, .dsrc-host { padding: 16px; }
  .dsrc-host-actions { gap: 14px; }
}

@container (max-width:654px) {
  .dsrc-version-full { display: none; }
  .dsrc-version-short { display: inline; }
}

@container (max-width:610px) {
  .dsrc-desktop-head {
    grid-template-columns: minmax(0,1fr) auto;
    gap: 14px 8px;
  }

  .dsrc-tabs { grid-row: 2; grid-column: 1 / -1; }
  .dsrc-tab { flex: 1 1 auto; padding-inline: 8px; }
  .dsrc-unified-home { grid-template-columns: minmax(0,1fr); margin-top: 14px; }
  .dsrc-unified-left { padding: 20px; }
  .dsrc-unified-right { padding: 18px 20px; }
  .dsrc-host { padding: 16px 20px; }
}

@container (max-width:540px) {
  .dsrc-host { flex-direction: column; align-items: stretch; gap: 12px; }
  .dsrc-host-actions { justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .dsrc-host-actions .dsrc-switch-label { gap: 7px; }
  .dsrc-host-actions .dsrc-power { min-width: 0; padding-inline: 9px; }
  .dsrc-host-identity { gap: 10px; }
  .dsrc-qr-code { width: min(172px,100%); }
  .dsrc-qr-cta-single { width: min(172px,100%); }
}

@container (max-width:480px) {
  .dsrc-head {
    gap: 8px;
    flex-wrap: wrap;
  }

  .dsrc-host,
  .dsrc-unified-left,
  .dsrc-unified-right {
    padding: 16px;
  }

  .dsrc-right-public-bar {
    flex-wrap: wrap;
  }

  .dsrc-device {
    flex-wrap: wrap;
  }

  .dsrc-device-main {
    flex-basis: 100%;
  }

  .dsrc-device>.dsrc-actions {
    justify-content: flex-end;
    width: 100%;
    margin-left: 0;
  }

  .dsrc-input {
    align-items: stretch;
    flex-wrap: wrap;
  }

  .dsrc-input input {
    flex-basis: 100%;
  }

  .dsrc-input .dsrc-button {
    flex: 1;
  }

  .dsrc-mode-switch {
    display: flex;
    width: 100%;
  }

  .dsrc-mode-switch button {
    flex: 1;
    min-width: 0;
  }

  .dsrc-net-row { padding: 12px 13px; gap: 8px; }
  .dsrc-net-row-right { gap: 4px; max-width: 48%; text-align: end; }
  .dsrc-net-drawer {
    padding-left: 24px;
  }

  .dsrc-net-drawer::before {
    left: 12px;
  }
}

@container (max-width:380px) {
  .dsrc-desktop-head h2 { font-size: 17px; }
  .dsrc-tab { font-size: 13px; padding-inline: 5px; }
  .dsrc-unified-right, .dsrc-host { padding: 14px; }
  .dsrc-device-row { flex-wrap: wrap; gap: 6px; }
  .dsrc-device-left { flex-basis: 100%; }
  .dsrc-device-right { margin-inline-start: 44px; flex-wrap: wrap; }
  .dsrc-device-ops { margin-inline-start: 36px; }
  .dsrc-device-card .dsrc-card-head { column-gap: 2px; }
  .dsrc-device-card .dsrc-card-head h3 { flex-shrink: 0; }
  .dsrc-right-public-bar { padding: 12px; gap: 10px; }
  .dsrc-right-public-bar>button { flex: auto; justify-content: center; }
  .dsrc-host-actions .dsrc-power svg { display: none; }
}

@container (max-width:306px) {
  .dsrc-desktop-head { gap: 10px 5px; }
  .dsrc-desktop-head h2 { font-size: 16px; }
  .dsrc-host-actions .dsrc-switch-label { font-size: 12px; gap: 5px; }
  .dsrc-host-actions .dsrc-power, .dsrc-qr-actions .dsrc-button { font-size: 13px; padding-inline: 7px; }
  .dsrc-host-identity { gap: 8px; }
  .dsrc-host-icon { width: 34px; height: 34px; }
  .dsrc-host-icon svg { width: 21px; }
  .dsrc-tab { font-size: 12px; padding-inline: 4px; }
  .dsrc-qr-actions .dsrc-refresh-qr { width: 44px; }
  .dsrc-device-card .dsrc-card-head { row-gap: 0; }
}

@media (max-width:560px),(pointer:coarse) {
  .dsrc-dialog {
    --rc-top: 16px;
    --rc-inset: 16px;
  }

  .dsrc-dialog .dsrc-head {
    padding-right: 48px;
  }

  .dsrc-close {
    width: 44px;
    height: 44px;
    top: 9px;
    right: 8px;
  }

  .dsrc-entry {
    min-width: 44px;
    min-height: 44px;
  }

  .dsrc-name-edit button { height: 38px; width: 38px; }
  .dsrc-host-info .dsrc-name-edit { margin-block: 0; }
  .dsrc-host-input { height: 38px; }

  .dsrc-rename {
    height: 44px;
    font-size: 16px;
  }

  .dsrc-device-list {
    max-height: none;
    overflow: visible;
    overscroll-behavior: auto;
  }

  .dsrc-icon-ops:not([hidden]) {
    opacity: 1;
  }

  .dsrc-icon-btn {
    width: 36px;
    height: 36px;
  }

  .dsrc-qr-sublink {
    min-height: 36px;
  }

  .dsrc {
    font-size: 15px;
  }

  .dsrc h3 {
    font-size: 16px;
  }

  .dsrc-tab,
  .dsrc-button,
  .dsrc-host-actions .dsrc-switch-label,
  .dsrc-qr-actions .dsrc-button,
  .dsrc-device-card .dsrc-ghost-sm,
  .dsrc-summary-cta,
  .dsrc .dsrc-stop,
  .dsrc-switch-label {
    min-height: 44px;
  }

  .dsrc-button,
  .dsrc-input input {
    font-size: 15px;
  }

  .dsrc-mini-btn,
  .dsrc-ghost-sm,
  .dsrc-link-btn,
  .dsrc-notice-action {
    min-height: 44px;
    font-size: 14px;
  }

  .dsrc-input input {
    height: 44px;
  }

  .dsrc-mode-switch button {
    min-height: 44px;
    font-size: 14px;
  }

  .dsrc-muted,
  .dsrc-note,
  .dsrc-sub,
  .dsrc-field-label,
  .dsrc-inline-notice,
  .dsrc-panel-message {
    font-size: 13.5px;
  }
}

@media (prefers-reduced-motion:reduce) {
  .dsrc * {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}

/* Mobile Control Center: Apple iOS Settings 3-card one-handed layout */
.dsrc-mobile-root {
  max-width: 560px;
}

.dsrc-mobile-center {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 12px;
}

.dsrc-mobile-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 18px;
  border: 0;
  border-radius: 18px;
  box-shadow: var(--rc-sheet-shadow);
}

.dsrc-mobile-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.dsrc-mobile-hosts-link {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 11px;
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-accent) 11%,transparent);
  color: var(--rc-accent);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
}

.dsrc-mobile-hosts-link:hover {
  background: color-mix(in srgb,var(--rc-accent) 18%,transparent);
}

.dsrc-mobile-host-hero {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--rc-fill);
}

.dsrc-mobile-host-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.dsrc-mobile-host-name {
  font-size: 15.5px;
  font-weight: 650;
  letter-spacing: -.015em;
  overflow-wrap: anywhere;
}

.dsrc-mobile-route-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.dsrc-mobile-section-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsrc-mobile-segmented {
  display: grid;
  grid-template-columns: repeat(2,minmax(0,1fr));
  gap: 4px;
  margin: 0;
  padding: 4px;
  border: 1px solid var(--rc-line);
  border-radius: 12px;
  background: var(--rc-fill);
}

.dsrc-mobile-seg-btn {
  appearance: none;
  min-height: 44px;
  padding: 8px 6px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 13px;
  font-weight: 550;
  line-height: 1.3;
  white-space: nowrap;
  transition: background .16s,color .16s,box-shadow .16s;
}

.dsrc-mobile-seg-btn[aria-pressed="true"] {
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-weight: 650;
  box-shadow: 0 2px 6px rgba(24,32,56,.1);
}

.dsrc-mobile-reprobe-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.dsrc-mobile-touch {
  min-height: 44px;
  border-radius: 10px;
}

.dsrc-mobile-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsrc-mobile-toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-height: 44px;
  cursor: pointer;
}

.dsrc-mobile-toggle-row .dsrc-switch-label {
  min-height: 44px;
  padding: 0 2px;
  flex: none;
}

.dsrc-mobile-toggle-row .dsrc-switch {
  width: 44px;
  height: 26px;
}

.dsrc-mobile-toggle-row .dsrc-switch::after {
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
}

.dsrc-mobile-toggle-row .dsrc-switch-label input:checked+.dsrc-switch::after {
  transform: translateX(18px);
}

.dsrc-mobile-toggle-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsrc-mobile-toggle-copy strong {
  font-size: 14px;
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-mobile-toggle-copy span {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--rc-muted);
}

.dsrc-mobile-subtoggles {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--rc-fill);
}

.dsrc-mobile-guide-pill {
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb,var(--rc-accent) 24%,var(--rc-line));
  background: color-mix(in srgb,var(--rc-accent) 7%,var(--rc-paper));
  color: var(--rc-ink);
  font-size: 13px;
  line-height: 1.5;
}

.dsrc-mobile-divider {
  height: 1px;
  background: var(--rc-hairline);
}

.dsrc-mobile-pwa-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid var(--rc-line);
  background: var(--rc-fill);
}

.dsrc-mobile-pwa-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsrc-mobile-pwa-copy strong {
  font-size: 13.5px;
  font-weight: 600;
}

.dsrc-mobile-pwa-copy span {
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--rc-muted);
}

.dsrc-mobile-pwa-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.dsrc-mobile-dismiss-btn {
  display: inline-grid;
  place-items: center;
  min-width: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 20px;
  line-height: 1;
}

.dsrc-mobile-dismiss-btn:hover {
  background: color-mix(in srgb,var(--rc-ink) 8%,transparent);
  color: var(--rc-ink);
}

.dsrc-mobile-self-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.dsrc-mobile-self-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dsrc-mobile-self-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsrc-mobile-self-name-line strong {
  font-size: 15px;
  font-weight: 650;
  overflow-wrap: anywhere;
}

.dsrc-mobile-rename-form {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsrc-mobile-rename-input {
  width: 100%;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  font-size: 15px;
}

.dsrc-mobile-rename-actions {
  display: flex;
  gap: 8px;
}

.dsrc-mobile-rename-actions .dsrc-button {
  flex: 1;
}

.dsrc-mobile-device-actions {
  display: flex;
}

.dsrc-mobile-device-actions .dsrc-button {
  width: 100%;
}

.dsrc-mobile-unpair-btn {
  width: 100%;
  border-color: color-mix(in srgb,var(--rc-danger) 36%,var(--rc-line));
  color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 5%,transparent);
  font-weight: 600;
}

.dsrc-mobile-unpair-btn:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 11%,transparent);
  border-color: var(--rc-danger);
}

.dsrc-mobile-diag-alert {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid color-mix(in srgb,var(--rc-warm) 35%,var(--rc-line));
  border-radius: 14px;
  background: var(--rc-warm-soft);
  color: var(--rc-ink);
  font-size: 13.5px;
  line-height: 1.5;
}

.dsrc-mobile-diag-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 4px 0 8px;
}

.dsrc-mobile-quiet-link {
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12.5px;
}

.dsrc-mobile-quiet-link:hover {
  color: var(--rc-ink);
  background: var(--rc-fill);
}
`
