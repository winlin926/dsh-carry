export const desktop = `
.dsrc-desktop-head {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 0 2px;
  margin-bottom: 12px;
}

.dsrc-head-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 30px;
}

.dsrc-desktop-head h2 {
  font-size: 18px;
  line-height: 1.35;
  letter-spacing: -.02em;
}

.dsrc-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-ver-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-fill);
  color: var(--rc-muted);
  font-size: 11px;
  font-weight: 530;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex: none;
  transition: background .15s ease,color .15s ease,border-color .15s ease;
}

button.dsrc-ver-pill {
  cursor: pointer;
}

button.dsrc-ver-pill:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-ink) 7%,transparent);
  border-color: var(--rc-line);
  color: var(--rc-ink);
}

.dsrc-ver-pill.is-available {
  border-color: var(--rc-cta-border);
  background: var(--rc-cta-bg);
  color: var(--rc-cta-ink);
}

.dsrc-ver-pill.is-available:hover:not(:disabled) {
  border-color: var(--rc-cta-hover-border);
  background: var(--rc-cta-hover-bg);
  color: var(--rc-cta-hover-ink);
}

.dsrc-ver-pill.is-error {
  border-color: color-mix(in srgb,var(--rc-danger) 45%,var(--rc-line));
  color: var(--rc-danger);
}

.dsrc-ver-pill svg {
  height: 11px;
  opacity: 0;
  margin-left: -2px;
  width: 0;
  transition: opacity .15s ease,width .15s ease,margin .15s ease;
}

.dsrc-ver-pill:hover svg,
.dsrc-ver-pill.is-checking svg {
  opacity: .85;
  width: 11px;
  margin-left: 0;
}

.dsrc-ver-pill.is-checking svg {
  animation: dsrc-spin .7s linear infinite;
}

.dsrc-gh-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: var(--rc-muted);
  text-decoration: none;
  flex: none;
  transition: background .15s ease,color .15s ease;
}

.dsrc-gh-icon-btn:hover {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-gh-icon-btn svg {
  width: 14.5px;
  height: 14.5px;
}

.dsrc-tabs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--rc-hairline);
}

.dsrc-tabs {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 20px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.dsrc-tab {
  position: relative;
  border: 0;
  background: transparent;
  border-radius: 0;
  padding: 4px 2px 9px;
  margin-bottom: -1px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--rc-muted);
  transition: color .15s ease;
}

.dsrc-tab:hover { color: var(--rc-ink); }

.dsrc-tab[aria-selected=true] {
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-tab::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: var(--rc-accent);
  transform: scaleX(0);
  opacity: 0;
  transition: transform .18s cubic-bezier(.22,1,.36,1),opacity .15s ease;
}

.dsrc-tab[aria-selected=true]::after {
  transform: scaleX(1);
  opacity: 1;
}

.dsrc-global-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 23px;
  padding: 0 9px;
  margin-bottom: 6px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 560;
  letter-spacing: .01em;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-paper);
  color: var(--rc-muted);
  white-space: nowrap;
  user-select: none;
  flex: none;
}

.dsrc-global-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--rc-muted);
  flex: none;
}

.dsrc-global-status.is-live {
  background: color-mix(in srgb,var(--rc-teal) 9%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-teal) 24%,transparent);
  color: var(--rc-teal);
}

.dsrc-global-status.is-live .dsrc-global-status-dot {
  background: var(--rc-teal);
}

.dsrc-global-status.is-pending {
  background: color-mix(in srgb,var(--rc-accent) 11%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-accent) 28%,transparent);
  color: var(--rc-accent-text);
}

.dsrc-global-status.is-pending .dsrc-global-status-dot {
  background: var(--rc-accent);
}

.dsrc-dialog:has(> .dsrc-desktop) {
  padding: 0;
  overflow: hidden;
}

.dsrc-dialog > .dsrc-desktop {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-height: inherit;
  padding-inline: var(--rc-inset);
}

.dsrc-dialog .dsrc-desktop-head {
  margin-top: var(--rc-top);
  flex: none;
}

.dsrc-dialog .dsrc-desktop-body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  margin-inline: calc(-1 * var(--rc-inset));
  padding: 0 var(--rc-inset) 18px;
  scrollbar-width: thin;
}

.dsrc-dialog .dsrc-desktop-body > .dsrc-inline-notice,
.dsrc-dialog .dsrc-desktop-body > .dsrc-panel-message {
  margin-top: 0;
  margin-bottom: 12px;
}

.dsrc-ver-bare {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  height: 24px;
  padding: 0 7px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  transition: background .15s,color .15s;
}

.dsrc-ver-bare::before {
  content: '';
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--rc-accent);
}

.dsrc-refresh-qr[aria-busy=true] svg {
  animation: dsrc-spin 1s linear infinite;
}

/* Unified Cohesive Sheet */
.dsrc-unified-home {
  display: grid;
  grid-template-columns: 248px minmax(0,1fr);
  align-items: stretch;
  gap: 0;
  margin-top: 0;
  background: var(--rc-paper);
  border: 1px solid var(--rc-line);
  border-radius: 16px;
  box-shadow: var(--rc-sheet-shadow);
  overflow: hidden;
}

.dsrc-host {
  display: flex;
  flex-direction: row;
  grid-column: 1 / -1;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
  padding: 14px 20px;
  border: 0;
  border-bottom: 1px solid var(--rc-hairline);
  border-radius: 0;
  background: color-mix(in srgb,var(--rc-ink) 1.6%,var(--rc-paper));
  box-shadow: none;
}

.dsrc-host-identity,
.dsrc-host-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.dsrc-host-actions {
  gap: 10px;
  flex: none;
}

.dsrc-host-divider {
  width: 1px;
  height: 18px;
  background: var(--rc-hairline);
  flex: none;
}

.dsrc-host-awake {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px 4px 8px;
  border-radius: 9px;
  transition: background .2s ease;
}

.dsrc-host-awake.is-active {
  background: color-mix(in srgb,var(--rc-teal) 10%,transparent);
}

.dsrc-host-awake.is-armed {
  background: color-mix(in srgb,var(--rc-warm) 10%,transparent);
}

.dsrc-host-awake-label {
  display: inline-flex;
  align-items: center;
  gap: 4.5px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--rc-muted);
  white-space: nowrap;
  transition: color .2s ease;
}

.dsrc-host-awake.is-active .dsrc-host-awake-label {
  color: var(--rc-ink);
}

.dsrc-host-awake.is-armed .dsrc-host-awake-label {
  color: var(--rc-warm);
  font-weight: 560;
}

.dsrc-awake-tip-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.dsrc-awake-tip-btn {
  width: 14px;
  height: 14px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--rc-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  opacity: .62;
  transition: opacity .15s ease,color .15s ease;
}

.dsrc-awake-tip-btn:hover {
  opacity: 1;
  color: var(--rc-ink);
}

.dsrc-awake-tip-btn svg {
  width: 13px;
  height: 13px;
}

.dsrc-awake-popover {
  position: absolute;
  right: -12px;
  top: calc(100% + 10px);
  width: 256px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--rc-hint-bg);
  border: 1px solid var(--rc-hint-border);
  color: #f4f5f8;
  font-size: 11.5px;
  font-weight: 400;
  line-height: 1.5;
  box-shadow: var(--rc-popover-shadow);
  z-index: 40;
  text-align: left;
  white-space: pre-line;
  animation: dsrc-fade-slide .16s cubic-bezier(.22,1,.36,1);
}

.dsrc-host-awake .dsrc-switch-label {
  gap: 0;
  min-height: 24px;
  margin-left: 2px;
}

.dsrc-host-awake .dsrc-switch {
  width: 30px;
  height: 17px;
  background: color-mix(in srgb,var(--rc-ink) 16%,transparent);
}

.dsrc-host-awake .dsrc-switch::after {
  top: 2px;
  left: 2px;
  width: 13px;
  height: 13px;
  box-shadow: 0 1px 2px rgba(0,0,0,.18);
}

.dsrc-host-awake .dsrc-switch-label input:checked+.dsrc-switch::after {
  transform: translateX(13px);
}

.dsrc-host-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  flex: none;
  color: var(--rc-muted);
  background: var(--rc-fill);
  transition: background .2s ease,color .2s ease;
}

.dsrc-host[data-state=ready] .dsrc-host-icon {
  color: var(--rc-teal);
  background: color-mix(in srgb,var(--rc-teal) 11%,var(--rc-paper));
}

.dsrc-host-icon svg { width: 22px; }
.dsrc-host-info { min-width: 0; }

.dsrc-host-name,
.dsrc-host-status {
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 4px;
  text-align: start;
}

.dsrc-host-name,
.dsrc-host-input {
  color: var(--rc-ink);
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}

.dsrc-name-edit {
  display: flex;
  max-width: 100%;
  align-items: center;
  gap: 5px;
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 0;
}

.dsrc-host-info .dsrc-name-edit { margin: -5px 0 1px; }
.dsrc-device-info .dsrc-rename { min-width: 0; }
.dsrc-host-input {
  width: 220px;
  min-width: 0;
  height: 30px;
  padding: 0 7px;
  border: 1px solid var(--rc-line);
  border-radius: 7px;
  background: var(--rc-paper);
}

.dsrc-name-edit button {
  display: grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-name-edit button:first-of-type {
  background: color-mix(in srgb,var(--rc-accent) 12%,var(--rc-paper));
  color: var(--rc-accent-text);
}

.dsrc-name-edit button:hover:not(:disabled) { box-shadow: inset 0 0 0 1px currentColor; }
.dsrc-name-edit svg { width: 16px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }

.dsrc-host-name span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-host-name svg { width: 14px; flex: none; color: var(--rc-muted); }
.dsrc-host-name:hover:not(:disabled) svg { color: var(--rc-accent-text); }

.dsrc-host-status {
  margin-top: 3px;
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 18px;
}

.dsrc-host-status:hover { color: var(--rc-ink); }
.dsrc-host-status .dsrc-dot { width: 7px; height: 7px; margin-inline-start: 1px; }
.dsrc-host[data-state=ready] .dsrc-dot { color: var(--rc-teal); }
.dsrc-host[data-state=busy] .dsrc-dot,
.dsrc-host[data-state=blocked] .dsrc-dot { color: var(--rc-warm); }
.dsrc-host[data-state=error] .dsrc-dot { color: var(--rc-danger); }

.dsrc-power {
  min-width: 100px;
  font-weight: 550;
  color: var(--rc-ink);
}

.dsrc-power svg { width: 15px; }
.dsrc-power:not(.dsrc-primary):hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 6%,transparent);
  border-color: color-mix(in srgb,var(--rc-danger) 40%,var(--rc-line));
  color: var(--rc-danger);
}

.dsrc-unified-left {
  min-width: 0;
  min-height: 304px;
  padding: 0;
  border: 0;
  border-right: 1px solid var(--rc-hairline);
  border-radius: 0;
  display: flex;
  flex-direction: column;
  background: transparent;
  box-shadow: none;
}

.dsrc-unified-right {
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 304px;
  max-height: 304px;
  padding: 0;
  gap: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow: hidden;
}

/* Android App download button and dialog */
.dsrc-android-app-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--rc-hairline);
  border-radius: 999px;
  background: var(--rc-fill);
  color: var(--rc-muted);
  font-size: 11px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  flex: none;
  cursor: pointer;
  transition: background .15s ease,color .15s ease,border-color .15s ease;
}

.dsrc-android-app-btn:hover {
  background: color-mix(in srgb,var(--rc-ink) 7%,transparent);
  border-color: var(--rc-line);
  color: var(--rc-ink);
}

.dsrc-android-app-btn svg {
  width: 12px;
  height: 12px;
  flex: none;
}

.dsrc-dialog.dsrc-android-dialog {
  position: relative;
  width: min(480px,calc(100vw - 32px));
  padding: 0;
  overflow: hidden;
  background: var(--rc-paper);
}

.dsrc-android-dialog .dsrc-close {
  top: 12px;
  right: 12px;
}

.dsrc-android-dialog-body {
  max-height: calc(100dvh - 40px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 22px 22px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dsrc-android-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 28px;
}

.dsrc-android-eyebrow {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
  color: var(--rc-accent-text);
}

.dsrc-android-head h3 {
  margin: 0;
  font-size: 17px;
  line-height: 1.35;
}

.dsrc-android-head p {
  margin: 0;
  color: var(--rc-muted);
  font-size: 12.5px;
  line-height: 1.55;
}

.dsrc-android-state {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 4px;
  color: var(--rc-muted);
}

.dsrc-android-state .dsrc-loading-mark {
  width: 18px;
  height: 18px;
}

.dsrc-android-fallback,
.dsrc-android-lan-unavailable,
.dsrc-android-hint,
.dsrc-android-expiry {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--rc-muted);
}

.dsrc-android-fallback a,
.dsrc-android-footer a {
  color: var(--rc-accent-text);
  text-decoration: none;
  font-weight: 550;
}

.dsrc-android-fallback a:hover,
.dsrc-android-footer a:hover {
  text-decoration: underline;
}

.dsrc-android-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid var(--rc-line);
  border-radius: 12px;
  background: var(--rc-fill);
  padding: 14px;
}

.dsrc-android-empty strong {
  font-size: 13.5px;
}

.dsrc-android-empty p {
  margin: 0;
  color: var(--rc-muted);
  font-size: 12.5px;
}

.dsrc-android-link-btn {
  display: inline-flex;
  align-items: center;
  text-decoration: none;
}

.dsrc-android-meta {
  margin: 0;
  display: grid;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--rc-hairline);
  border-radius: 10px;
  background: var(--rc-fill);
}

.dsrc-android-meta > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.dsrc-android-meta dt {
  color: var(--rc-muted);
  font-size: 12px;
  flex: none;
}

.dsrc-android-meta dd {
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 12.5px;
  font-weight: 550;
  text-align: right;
}

.dsrc-android-meta code,
.dsrc-android-code {
  font-family: ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size: 11.5px;
  color: var(--rc-ink);
  overflow-wrap: anywhere;
}

.dsrc-android-copy {
  border: 1px solid var(--rc-hairline);
  background: var(--rc-paper);
  border-radius: 999px;
  padding: 1px 7px;
  font-size: 11px;
  color: var(--rc-muted);
  cursor: pointer;
}

.dsrc-android-copy:hover {
  color: var(--rc-ink);
  border-color: var(--rc-line);
}

.dsrc-android-notes {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--rc-ink);
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.dsrc-android-qr-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--rc-line);
  border-radius: 13px;
  background: var(--rc-paper);
  text-align: center;
}

.dsrc-android-qr-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsrc-android-qr-head strong {
  font-size: 13px;
  font-weight: 600;
}

.dsrc-android-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-fill);
  color: var(--rc-muted);
  font-size: 10.5px;
  font-weight: 600;
}

.dsrc-android-pill.is-lan {
  color: var(--rc-teal);
  border-color: color-mix(in srgb,var(--rc-teal) 32%,transparent);
  background: color-mix(in srgb,var(--rc-teal) 11%,transparent);
}

.dsrc-android-qr-box {
  width: 188px;
  height: 188px;
  padding: 8px;
  border-radius: 12px;
  background: #ffffff;
  border: 1px solid var(--rc-hairline);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.dsrc-android-qr-box img {
  width: 100%;
  height: 100%;
  display: block;
  image-rendering: pixelated;
}

.dsrc-android-qr-placeholder {
  color: #5d6470;
  font-size: 12px;
  text-align: center;
}

.dsrc-android-qr-error {
  margin: 0;
  color: var(--rc-danger);
  font-size: 12px;
}

.dsrc-android-expiry {
  color: var(--rc-teal);
  font-weight: 550;
}

.dsrc-android-lan-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsrc-android-lan-btn {
  flex: 1;
  min-width: 180px;
}

.dsrc-android-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 2px;
  font-size: 12px;
}
`
