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
  background: color-mix(in srgb,var(--rc-ink) 7%,transparent);
}

.dsrc-entry-dot {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--rc-accent,#D97757);
  box-shadow: 0 0 0 2px var(--dsw-alias-bg-base,#fff);
}

.dsrc-entry svg {
  width: 18px;
  height: 18px;
}

.dsrc-dialog {
  box-sizing: border-box;
  border: 1px solid var(--rc-dialog-border);
  background: var(--rc-frame-bg,#f4f3ee);
  color: var(--rc-ink);
  border-radius: 18px;
  --rc-top: 24px;
  --rc-inset: 28px;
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

@container (max-width:610px) {
  .dsrc-tabs-row { flex-wrap: wrap; gap: 8px; }
  .dsrc-unified-home { grid-template-columns: minmax(0,1fr); margin-top: 12px; }
  .dsrc-unified-left { height: auto; max-height: none; min-height: 0; overflow: visible; border-right: 0; border-bottom: 1px solid var(--rc-hairline); }
  .dsrc-unified-right { height: auto; max-height: none; overflow: visible; }
  .dsrc-right-devices { overflow: visible; }
  .dsrc-device-card { overflow: visible; }
  .dsrc-device-list { max-height: 256px; }
  .dsrc-host { padding: 14px 16px; }
}

@container (max-width:540px) {
  .dsrc-host { flex-direction: column; align-items: stretch; gap: 12px; }
  .dsrc-host-actions { justify-content: space-between; gap: 8px; flex-wrap: wrap; }
  .dsrc-host-divider { display: none; }
  .dsrc-host-actions .dsrc-power { min-width: 0; padding-inline: 10px; }
  .dsrc-host-identity { gap: 10px; }
  .dsrc-qr-code { width: min(168px,100%); height: auto; aspect-ratio: 1; }
}

@container (max-width:480px) {
  .dsrc-host {
    padding: 14px 16px;
  }

  .dsrc-unified-left .dsrc-pairing,
  .dsrc-right-public-bar,
  .dsrc-right-devices {
    padding-inline: 16px;
  }

  .dsrc-right-public-bar {
    flex-wrap: wrap;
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
  .dsrc-tab { font-size: 13px; padding-inline: 2px; }
  .dsrc-host { padding: 12px 14px; }
  .dsrc-unified-left .dsrc-pairing,
  .dsrc-right-devices { padding-inline: 14px; }
  .dsrc-device-row { flex-wrap: wrap; gap: 6px; }
  .dsrc-device-left { flex-basis: 100%; }
  .dsrc-device-right { margin-inline-start: 44px; flex-wrap: wrap; }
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
  .dsrc-device-card .dsrc-card-head { row-gap: 0; }
}

@media (max-width:560px),(pointer:coarse) {
  .dsrc-dialog {
    --rc-top: 16px;
    --rc-inset: 16px;
  }

  .dsrc-close {
    width: 44px;
    height: 44px;
    top: 9px;
    right: 8px;
  }

  .dsrc-dialog.dsrc-android-dialog .dsrc-close {
    top: 8px;
    right: 8px;
    width: 44px;
    height: 44px;
  }

  .dsrc-android-dialog .dsrc-android-seg-btn {
    height: 44px;
  }

  .dsrc-android-dialog .dsrc-android-inline-refresh {
    width: 44px;
    height: 44px;
  }

  .dsrc-android-dialog .dsrc-android-overlay-btn {
    height: 44px;
  }

  .dsrc-android-dialog .dsrc-android-pill-btn {
    height: 44px;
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
    max-width: 76px;
    margin-left: 6px;
    pointer-events: auto;
  }

  .dsrc-qr-hover-refresh { display: none; }
  .dsrc-qr-actions .dsrc-qr-tool-refresh { display: inline-flex; gap: 4px; }
  .dsrc-qr-tool-refresh svg { width: 15px; height: 15px; }
  .dsrc-qr-actions .dsrc-qr-copy-btn { padding-inline: 7px; }

  .dsrc-icon-btn {
    width: 36px;
    height: 36px;
  }

  .dsrc {
    font-size: 15px;
  }

  .dsrc h3 {
    font-size: 16px;
  }

  .dsrc-tab,
  .dsrc-button,
  .dsrc-desktop .dsrc-button,
  .dsrc-host-actions .dsrc-switch-label,
  .dsrc-qr-actions .dsrc-button,
  .dsrc-qr-actions .dsrc-qr-copy-btn,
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

/* Mobile Control Center: inherit DSH host palette so light/dark changes follow the host automatically. */
.dsrc-mobile-root,
.dsrc-dialog:has(> .dsrc-mobile-root),
[data-theme="light"] :is(.dsrc-mobile-root,.dsrc-dialog:has(> .dsrc-mobile-root)) {
  --rc-ink: var(--dsw-alias-label-primary, #0f1115);
  --rc-muted: var(--dsw-alias-label-secondary, #61666b);
  --rc-line: var(--dsw-alias-border-l2, rgba(15,17,21,.1));
  --rc-paper: var(--dsw-alias-bg-layer-2, #ffffff);
  --rc-frame-bg: var(--dsw-alias-bg-module-platform, #f5f6f7);
  --rc-dialog-border: var(--dsw-alias-border-l2, rgba(15,17,21,.09));
  --rc-sheet-shadow: 0 1px 2px rgba(15,17,21,.04), 0 6px 20px rgba(15,17,21,.03);
  --rc-hairline: var(--dsw-alias-border-l2, rgba(15,17,21,.08));
  --rc-fill: var(--dsw-alias-bg-module-platform, #f5f6f7);
  --rc-toast-bg: var(--dsw-alias-bg-layer-2, #ffffff);
  --rc-toast-ink: var(--dsw-alias-label-primary, #0f1115);
  --rc-toast-border: var(--dsw-alias-border-l2, rgba(15,17,21,.09));
  --rc-toast-shadow: 0 6px 20px rgba(15,17,21,.09), 0 1px 3px rgba(15,17,21,.06);
  --rc-accent: #d97757;
  --rc-accent-text: #b84d2c;
}

@media (prefers-color-scheme: dark) {
  .dsrc-mobile-root,
  .dsrc-dialog:has(> .dsrc-mobile-root) {
  --rc-ink: var(--dsw-alias-label-primary, #f9fafb);
  --rc-muted: var(--dsw-alias-label-secondary, #cfd3d6);
  --rc-line: var(--dsw-alias-border-l2, rgba(255,255,255,.12));
  --rc-paper: var(--dsw-alias-bg-layer-2, #2c2c2e);
  --rc-frame-bg: var(--dsw-alias-bg-layer-1, #232324);
  --rc-dialog-border: var(--dsw-alias-border-l2, rgba(255,255,255,.1));
  --rc-sheet-shadow: 0 2px 18px rgba(0,0,0,.28);
  --rc-hairline: var(--dsw-alias-border-l2, rgba(255,255,255,.09));
  --rc-fill: var(--dsw-alias-bg-module-platform, #353638);
  --rc-toast-bg: var(--dsw-alias-bg-layer-2, #2c2c2e);
  --rc-toast-ink: var(--dsw-alias-label-primary, #f9fafb);
  --rc-toast-border: var(--dsw-alias-border-l2, rgba(255,255,255,.12));
  --rc-toast-shadow: 0 10px 28px rgba(0,0,0,.44), 0 1px 3px rgba(0,0,0,.28);
  --rc-accent: #d97757;
  --rc-accent-text: #f3a385;
  }
}

:is([data-theme="dark"],.dark,[data-ds-dark-theme]) :is(.dsrc-mobile-root,.dsrc-dialog:has(> .dsrc-mobile-root)) {
  --rc-ink: var(--dsw-alias-label-primary, #f9fafb);
  --rc-muted: var(--dsw-alias-label-secondary, #cfd3d6);
  --rc-line: var(--dsw-alias-border-l2, rgba(255,255,255,.12));
  --rc-paper: var(--dsw-alias-bg-layer-2, #2c2c2e);
  --rc-frame-bg: var(--dsw-alias-bg-layer-1, #232324);
  --rc-dialog-border: var(--dsw-alias-border-l2, rgba(255,255,255,.1));
  --rc-sheet-shadow: 0 2px 18px rgba(0,0,0,.28);
  --rc-hairline: var(--dsw-alias-border-l2, rgba(255,255,255,.09));
  --rc-fill: var(--dsw-alias-bg-module-platform, #353638);
  --rc-toast-bg: var(--dsw-alias-bg-layer-2, #2c2c2e);
  --rc-toast-ink: var(--dsw-alias-label-primary, #f9fafb);
  --rc-toast-border: var(--dsw-alias-border-l2, rgba(255,255,255,.12));
  --rc-toast-shadow: 0 10px 28px rgba(0,0,0,.44), 0 1px 3px rgba(0,0,0,.28);
  --rc-accent: #d97757;
  --rc-accent-text: #f3a385;
}

.dsrc-mobile-root {
  max-width: 560px;
}

.dsrc-mobile-root:not(.dsrc-dialog > .dsrc-mobile-root) {
  background: var(--rc-frame-bg);
  padding: 14px;
  border-radius: 16px;
}

.dsrc-m-mc {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 12px;
}

.dsrc-m-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 2px 2px 0;
  min-width: 0;
}

.dsrc-dialog .dsrc-m-head {
  padding-right: 44px;
}

.dsrc-m-title-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
}

.dsrc-m-head h2 {
  margin: 0;
  min-width: 0;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 21px;
  line-height: 1.3;
  font-weight: 700;
  letter-spacing: -.025em;
  color: var(--rc-ink);
}

.dsrc-m-title-group .dsrc-ver-pill {
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--rc-fill);
  font-size: 11px;
}

.dsrc-m-gh-btn {
  width: 36px;
  height: 36px;
  min-width: 36px;
  min-height: 36px;
  flex: none;
  border-radius: 10px;
}

.dsrc-m-gh-btn svg {
  width: 16px;
  height: 16px;
}

@media (max-width:360px) {
  .dsrc-m-head {
    gap: 6px;
  }

  .dsrc-m-title-group {
    gap: 4px;
  }

  .dsrc-m-head h2 {
    font-size: 18px;
  }

  .dsrc-m-title-group .dsrc-ver-pill {
    height: 19px;
    padding: 0 5px;
    font-size: 10.5px;
  }
}

.dsrc-m-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 580;
  line-height: 1;
  white-space: nowrap;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-paper);
  color: var(--rc-muted);
}

.dsrc-m-status-pill.is-live {
  background: color-mix(in srgb,var(--rc-teal) 10%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-teal) 26%,transparent);
  color: var(--rc-teal);
}

.dsrc-m-status-pill.is-busy {
  background: color-mix(in srgb,var(--rc-accent) 11%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-accent) 28%,transparent);
  color: var(--rc-accent-text);
}

.dsrc-m-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}

.dsrc-m-status-pill.is-busy .dsrc-m-status-dot {
  animation: dsrc-pulse 1.1s ease-in-out infinite;
}

.dsrc-mobile-center {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.dsrc-m-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.dsrc-m-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 6px;
  font-size: 12px;
  font-weight: 560;
  line-height: 1.4;
  color: var(--rc-muted);
}

.dsrc-m-sec-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.dsrc-m-sec-sep {
  color: var(--rc-muted);
  opacity: .55;
  user-select: none;
}

.dsrc-m-sec-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: transparent;
  color: var(--rc-accent-text);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  min-height: 44px;
  padding: 0 8px;
  margin: -12px -4px;
  border-radius: 6px;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}

.dsrc-m-sec-link:hover {
  background: color-mix(in srgb,var(--rc-accent) 10%,transparent);
}

.dsrc-m-group {
  background: var(--rc-paper);
  border: 1px solid var(--rc-hairline);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(15,17,21,.035);
}

.dsrc-m-push-group {
  display: contents;
}

.dsrc-m-app-card {
  background: var(--rc-paper);
  border: 1px solid var(--rc-hairline);
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 1px 2px rgba(15,17,21,.035);
}

.dsrc-m-app-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
}

.dsrc-m-app-logo {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  object-fit: contain;
  flex: none;
}

.dsrc-m-app-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dsrc-m-app-copy strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--rc-ink);
  line-height: 1.25;
}

.dsrc-m-app-copy span {
  font-size: 11.5px;
  color: var(--rc-muted);
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-m-app-download {
  flex: none;
  height: 44px;
  padding: 0 13px;
  border-radius: 999px;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-fill);
  color: var(--rc-ink);
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color .14s ease, border-color .14s ease;
}

.dsrc-m-app-download:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-ink) 9%,var(--rc-fill));
  border-color: var(--rc-line);
}

.dsrc-m-app-download:disabled {
  opacity: .6;
  cursor: default;
}

.dsrc-m-app-close {
  flex: none;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 19px;
  line-height: 1;
  opacity: .6;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.dsrc-m-app-close:hover {
  opacity: 1;
}

.dsrc-m-app-notice {
  padding: 0 12px 10px;
}

.dsrc-m-app-notice .dsrc-inline-notice {
  margin: 0;
}

.dsrc-m-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  min-height: 52px;
  position: relative;
}

label.dsrc-m-row {
  cursor: pointer;
}

.dsrc-m-row + .dsrc-m-row::before,
.dsrc-m-note-row + .dsrc-m-row::before,
.dsrc-m-push-group + .dsrc-m-row::before {
  content: "";
  position: absolute;
  top: 0;
  left: 14px;
  right: 0;
  height: 1px;
  background: var(--rc-hairline);
}

.dsrc-m-row.is-sub {
  padding-left: 24px;
  min-height: 48px;
}

.dsrc-m-row.is-sub::before {
  left: 24px;
}

.dsrc-m-row.is-disabled {
  opacity: .56;
  cursor: not-allowed;
}

.dsrc-m-row-clickable {
  width: 100%;
  border: 0;
  background: transparent;
  text-align: left;
  font: inherit;
  color: inherit;
  cursor: pointer;
  transition: background .14s ease;
}

.dsrc-m-row-clickable:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-ink) 2.5%,transparent);
}

.dsrc-m-row-clickable:active:not(:disabled) {
  background: var(--rc-fill);
}

.dsrc-m-host-lead {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  flex: 1;
}

.dsrc-m-host-glyph {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: color-mix(in srgb,var(--rc-teal) 12%,var(--rc-paper));
  color: var(--rc-teal);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.dsrc-m-host-glyph.is-off {
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-m-host-glyph svg {
  width: 18px;
  height: 18px;
}

.dsrc-m-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.dsrc-m-copy strong {
  font-size: 14px;
  font-weight: 580;
  color: var(--rc-ink);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.dsrc-m-copy span {
  font-size: 12px;
  color: var(--rc-muted);
  line-height: 1.38;
  overflow-wrap: anywhere;
}

.dsrc-m-route-sub {
  color: var(--rc-teal) !important;
  font-weight: 520;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-m-route-sub.is-off {
  color: var(--rc-muted) !important;
}

.dsrc-m-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex: none;
  cursor: pointer;
}

.dsrc-m-row.is-disabled .dsrc-m-switch {
  cursor: not-allowed;
}

.dsrc-m-switch input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: inherit;
}

.dsrc-m-switch-track {
  position: relative;
  width: 42px;
  height: 25px;
  border-radius: 999px;
  background: color-mix(in srgb,var(--rc-ink) 16%,transparent);
  transition: background .18s ease;
}

.dsrc-m-switch-track::after {
  content: "";
  position: absolute;
  top: 2.5px;
  left: 2.5px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,.22);
  transition: transform .2s cubic-bezier(.34,1.4,.64,1);
}

.dsrc-m-switch input:checked + .dsrc-m-switch-track {
  background: var(--rc-teal);
}

.dsrc-m-switch input:checked + .dsrc-m-switch-track::after {
  transform: translateX(17px);
}

.dsrc-m-switch input:disabled + .dsrc-m-switch-track {
  opacity: .45;
}

.dsrc-m-switch input:focus-visible + .dsrc-m-switch-track {
  outline: 2px solid var(--rc-accent);
  outline-offset: 2px;
}

.dsrc-m-route-block {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 11px 14px 13px;
  position: relative;
}

.dsrc-m-route-block::before {
  content: "";
  position: absolute;
  top: 0;
  left: 14px;
  right: 0;
  height: 1px;
  background: var(--rc-hairline);
}

.dsrc-m-route-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsrc-m-route-label {
  font-size: 13px;
  font-weight: 540;
  color: var(--rc-ink);
}

.dsrc-m-reprobe {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  font: inherit;
  font-size: 12px;
  font-weight: 520;
  min-height: 44px;
  padding: 0 8px;
  margin: -10px -6px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}

.dsrc-m-reprobe:hover {
  color: var(--rc-ink);
  background: var(--rc-fill);
}

.dsrc-m-reprobe svg {
  width: 12px;
  height: 12px;
  flex: none;
}

.dsrc-m-reprobe.is-checking svg {
  animation: dsrc-spin .9s linear infinite;
}

.dsrc-m-seg {
  display: grid;
  grid-template-columns: repeat(2,minmax(0,1fr));
  padding: 2.5px;
  border-radius: 9px;
  background: var(--rc-fill);
  border: 0;
  margin: 0;
  gap: 2px;
}

.dsrc-m-seg button {
  appearance: none;
  height: 44px;
  min-height: 44px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--rc-muted);
  font: inherit;
  font-size: 12.5px;
  font-weight: 540;
  padding: 0 8px;
  white-space: nowrap;
  cursor: pointer;
  transition: background .15s ease,color .15s ease,box-shadow .15s ease;
}

.dsrc-m-seg button[aria-pressed="true"] {
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15,17,21,.08);
}

.dsrc-m-note-row {
  padding: 10px 14px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--rc-muted);
  background: color-mix(in srgb,var(--rc-ink) 2.2%,var(--rc-paper));
  position: relative;
}

.dsrc-m-note-row:not(:first-child)::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 1px;
  background: var(--rc-hairline);
}

.dsrc-m-note-row.dsrc-m-wakelock-error {
  color: var(--rc-danger);
}

.dsrc-mobile-self-name-line {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.dsrc-mobile-self-name-line strong {
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.dsrc-m-edit-icon {
  width: 15px;
  height: 15px;
  color: var(--rc-muted);
  flex: none;
}

.dsrc-m-inline-rename {
  min-width: 0;
  margin: 0;
  padding: 12px 14px;
  border: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsrc-m-inline-rename input {
  width: 100%;
  height: 38px;
  padding: 0 11px;
  border-radius: 9px;
  border: 1px solid var(--rc-line);
  background: var(--rc-frame-bg);
  color: var(--rc-ink);
  font: inherit;
  font-size: 14px;
}

.dsrc-m-inline-rename input:focus {
  border-color: var(--rc-accent);
}

.dsrc-m-inline-rename-ops {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.dsrc-m-inline-rename-ops .dsrc-button {
  min-height: 36px;
  height: 36px;
  padding: 0 14px;
  border-radius: 9px;
  font-size: 13.5px;
}

.dsrc-m-danger-row {
  width: 100%;
  height: 46px;
  border: 0;
  background: transparent;
  color: var(--rc-danger);
  font: inherit;
  font-size: 14px;
  font-weight: 560;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background .14s ease;
}

.dsrc-m-danger-row:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 5%,transparent);
}

.dsrc-m-danger-row:active:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 9%,transparent);
}

.dsrc-mobile-touch {
  min-height: 44px;
  border-radius: 10px;
}

.dsrc-mobile-diag-alert {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 14px;
  border: 1px solid color-mix(in srgb,var(--rc-warm) 32%,var(--rc-line));
  border-radius: 14px;
  background: var(--rc-warm-soft);
  color: var(--rc-ink);
  font-size: 13px;
  line-height: 1.5;
}

.dsrc-mobile-diag-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: -4px;
  padding: 2px 0 8px;
}

.dsrc-mobile-quiet-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  padding: 8px 14px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--rc-muted);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color .14s ease, color .14s ease;
}

.dsrc-mobile-quiet-link svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.dsrc-mobile-quiet-link:hover {
  color: var(--rc-ink);
  background: var(--rc-fill);
}
`
