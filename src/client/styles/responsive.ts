export const responsive = `
/* sidebar entry and the dialog it opens */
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
  background: var(--rc-warm,#D97757);
  box-shadow: 0 0 0 2px var(--dsw-alias-background-primary,#fff);
}

.dsrc-entry svg {
  width: 18px;
  height: 18px;
}

.dsrc-dialog {
  box-sizing: border-box;
  border: 1px solid var(--dsw-alias-border-l2,#e4e0d8);
  background: var(--rc-paper);
  color: var(--rc-ink);
  border-radius: 16px;
  padding: 20px 22px 22px;
  width: min(960px,calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  overflow: auto;
  font: 13px/1.55 var(--dsh-font-family,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);
  box-shadow: 0 24px 80px #00000040;
}

.dsrc-dialog::backdrop {
  background: #20233480;
  backdrop-filter: blur(3px);
}

.dsrc-close {
  position: sticky;
  top: 0;
  float: right;
  z-index: 1;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  margin: -4px -6px 0 8px;
  box-shadow: 0 0 0 6px var(--rc-paper);
}

.dsrc-close:hover {
  background: #77736c22;
}

.dsrc-dialog.dsrc-prompt {
  width: min(400px,calc(100vw - 32px));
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

@container (max-width:720px) {
  .dsrc-grid-2 {
    grid-template-columns: minmax(0,1fr);
  }

  .dsrc-grid-2>*+* {
    border-left: 0;
    border-top: 1px solid var(--rc-hairline);
  }

  .dsrc-panel {
    grid-template-columns: minmax(0,1fr);
  }

  .dsrc-panel>*:nth-child(2n) {
    border-left: 0;
  }

  .dsrc-panel>*+* {
    border-top: 1px solid var(--rc-hairline);
  }
}

@container (max-width:560px) {
  .dsrc-hero-grid {
    grid-template-columns: minmax(0,1fr);
    gap: 18px;
  }

  .dsrc-hero-qr-col {
    align-items: center;
  }
}

@container (max-width:480px) {
  .dsrc-head {
    gap: 8px;
    flex-wrap: wrap;
  }

  .dsrc-surface {
    padding: 14px;
  }

  .dsrc-hero-card {
    padding: 14px;
  }

  .dsrc-tabs {
    gap: 0;
    padding: 2px;
  }

  .dsrc-panel>*,
  .dsrc-grid-2>.dsrc-surface {
    padding: 14px 16px;
  }

  .dsrc-tab {
    padding-right: 10px;
    padding-left: 10px;
  }

  .dsrc-kv-grid {
    grid-template-columns: minmax(0,1fr);
  }

  .dsrc-device-row,
  .dsrc-device {
    flex-wrap: wrap;
  }

  .dsrc-device-left,
  .dsrc-device-main {
    flex-basis: 100%;
  }

  .dsrc-device-left {
    align-items: flex-start;
  }

  .dsrc-device-ops,
  .dsrc-device>.dsrc-actions {
    justify-content: flex-end;
    width: 100%;
    margin-left: 0;
  }

  .dsrc-preferences>summary {
    align-items: flex-start;
    gap: 8px;
    padding: 12px 0;
  }

  .dsrc-settings-title {
    min-height: 26px;
  }

  .dsrc-summary-value {
    line-height: 1.5;
    padding-top: 2px;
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

  .dsrc-setting-row {
    align-items: flex-start;
  }

  .dsrc-status-note {
    align-items: flex-start;
    flex-direction: column;
    gap: 2px;
  }

  .dsrc-inline-notice {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .dsrc-notice-action {
    margin-left: auto;
  }

  .dsrc-mode-switch {
    display: flex;
    width: 100%;
  }

  .dsrc-mode-switch button {
    flex: 1;
    min-width: 0;
    padding-right: 5px;
    padding-left: 5px;
    white-space: normal;
  }

  .dsrc-node {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .dsrc-node-main {
    flex-basis: auto;
  }

  .dsrc-node>.dsrc-actions {
    justify-content: flex-end;
    width: 100%;
    margin-left: 0;
  }
}

@container (max-width:350px) {
  .dsrc-card-head {
    flex-wrap: wrap;
    row-gap: 6px;
  }

  .dsrc-cmd-row,
  .dsrc-url-bar {
    align-items: stretch;
    flex-direction: column;
  }

  .dsrc-cmd-row .dsrc-action-with-feedback,
  .dsrc-url-bar .dsrc-action-with-feedback {
    align-self: flex-end;
  }
}

@media (max-width:560px),(pointer:coarse) {
  .dsrc-dialog {
    padding: 16px;
  }

  .dsrc-dialog .dsrc-head {
    padding-right: 52px;
  }

  .dsrc-close {
    width: 44px;
    height: 44px;
    margin: -8px -8px 0 8px;
    font-size: 24px;
  }

  .dsrc-entry {
    min-width: 44px;
    min-height: 44px;
  }

  .dsrc summary {
    min-height: 44px;
  }

  .dsrc-networks summary {
    min-height: 44px;
  }

  .dsrc-rename {
    height: 44px;
    font-size: 16px;
  }

  .dsrc-device-list {
    max-height: none;
    overflow: visible;
    overscroll-behavior: auto;
  }

  .dsrc {
    font-size: 16px;
  }

  .dsrc h3 {
    font-size: 16px;
  }

  .dsrc-tab,
  .dsrc-button,
  .dsrc-cmd-row .dsrc-button,
  .dsrc-switch-label {
    min-height: 44px;
  }

  .dsrc-button,
  .dsrc-tab,
  .dsrc-input input {
    font-size: 16px;
  }

  .dsrc-mini-btn,
  .dsrc-ghost-sm,
  .dsrc-nic-chip,
  .dsrc-link-btn,
  .dsrc-cmd-row .dsrc-button,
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
  .dsrc-summary-value,
  .dsrc-field-label,
  .dsrc-field>label,
  .dsrc-status-note,
  .dsrc-inline-notice,
  .dsrc-panel-message {
    font-size: 14px;
  }

  .dsrc-hero-status strong {
    font-size: 16px;
  }

  .dsrc-setting-kicker {
    font-size: 12px;
  }

  .dsrc-placeholder {
    font-size: 14px;
  }

  .dsrc-node-meta,
  .dsrc-node-error,
  .dsrc-service-state {
    font-size: 14px;
  }
}

@media (prefers-reduced-motion:reduce) {
  .dsrc * {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}

@media (prefers-color-scheme:dark) {
  .dsrc,
  .dsrc-dialog {
    --rc-ink: var(--dsw-alias-label-primary,#eeedf4);
    --rc-muted: var(--dsw-alias-label-secondary,#adaeba);
    --rc-line: var(--dsw-alias-border-l2,#414451);
    --rc-paper: var(--dsw-alias-background-primary,#292b33);
    --rc-hairline: color-mix(in srgb,var(--rc-line) 62%,transparent);
    --rc-indigo: #a8b4ff;
    --rc-teal: #78cec0;
    --rc-violet: #b7a5f5;
    --rc-warm: #e4ae75;
    --rc-slate: #9aa7b4;
    --rc-danger: var(--dsw-alias-color-error,#EF9181);
    --rc-success: var(--dsw-alias-color-success,#83d2a6);
  }

  .dsrc-hero-qr-box {
    border-color: #4a4e5c;
  }
}
`
