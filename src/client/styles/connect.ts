export const connect = `
.dsrc-pairing {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  padding: 20px 22px 18px;
  gap: 0;
  width: 100%;
  min-width: 0;
  flex: 1;
}

.dsrc-qr-topbar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  position: relative;
  min-height: 24px;
  margin-bottom: 16px;
}

.dsrc-qr-topbar h3 {
  font-size: 14px;
  font-weight: 630;
  letter-spacing: -.01em;
  color: var(--rc-ink);
  margin: 0;
  white-space: nowrap;
  flex: none;
}

.dsrc-qr-mode-pill {
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
  padding: 2.5px 7.5px;
  border-radius: 999px;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-fill);
  color: var(--rc-muted);
  font-size: 11px;
  font-weight: 540;
  line-height: 1.4;
  white-space: nowrap;
  flex: none;
  transition: background .15s ease,color .15s ease,border-color .15s ease;
}

button.dsrc-qr-mode-pill:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-ink) 8%,transparent);
  color: var(--rc-ink);
}

.dsrc-qr-mode-pill.is-public {
  border-color: var(--rc-hairline);
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-qr-mode-pill svg {
  width: 12.5px;
  height: 12.5px;
  flex: none;
}

.dsrc-nic-trigger[aria-expanded=true] svg:last-child {
  transform: rotate(180deg);
}

.dsrc-qr-code {
  position: relative;
  margin: 0;
  padding: 12px;
  width: 176px;
  height: 176px;
  border-radius: 16px;
  background: #ffffff;
  border: 1px solid var(--rc-hairline);
  box-shadow: 0 3px 12px rgba(15,17,21,.04);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex: none;
}

.dsrc-qr-code img {
  width: 100%;
  height: 100%;
  display: block;
  image-rendering: pixelated;
  transition: filter .25s ease,opacity .25s ease;
}

.dsrc-qr-code.is-expired img {
  filter: blur(4px);
  opacity: .34;
}

.dsrc-qr-hover-refresh {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(16,20,32,.1);
  background: rgba(255,255,255,.9);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #1b1e2b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 2px 8px rgba(16,20,32,.12);
  opacity: 0;
  transform: scale(.92);
  transition: opacity .18s ease,transform .18s ease,background .15s ease;
}

.dsrc-qr-code:hover .dsrc-qr-hover-refresh,
.dsrc-qr-hover-refresh:focus-visible {
  opacity: 1;
  transform: scale(1);
}

.dsrc-qr-hover-refresh:hover:not(:disabled) {
  background: #ffffff;
}

.dsrc-qr-hover-refresh svg {
  width: 14px;
  height: 14px;
}

.dsrc-qr-expired-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px;
  text-align: center;
  background: rgba(255,255,255,.55);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
}

.dsrc-qr-expired-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border-radius: 999px;
  border: 1px solid rgba(16,20,32,.12);
  background: #ffffff;
  color: #1b1e2b;
  font-size: 12.5px;
  font-weight: 580;
  box-shadow: 0 4px 14px rgba(16,20,32,.12);
  transition: transform .15s ease,box-shadow .15s ease;
}

.dsrc-qr-expired-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgba(16,20,32,.16);
}

.dsrc-qr-expired-btn svg {
  width: 13.5px;
  height: 13.5px;
}

.dsrc-qr-expired-hint {
  font-size: 12px;
  color: #565c6e;
  font-weight: 500;
}

.dsrc-qr-copy-btn {
  width: auto;
  min-width: 0;
  height: 30px;
  margin-top: 6px;
  margin-bottom: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12.5px;
  font-weight: 540;
  transition: background .18s ease,border-color .18s ease,color .18s ease,transform .12s ease;
}

.dsrc-qr-copy-btn:hover:not(:disabled) {
  background: var(--rc-fill);
  border-color: transparent;
  color: var(--rc-ink);
}

.dsrc-qr-copy-btn:active:not(:disabled) {
  transform: scale(.99);
}

.dsrc-qr-copy-btn svg {
  width: 14px;
  height: 14px;
  color: var(--rc-muted);
  flex: none;
  transition: color .18s ease;
}

.dsrc-qr-copy-btn:hover:not(:disabled) svg {
  color: var(--rc-ink);
}

.dsrc-qr-copy-btn.is-copied {
  background: color-mix(in srgb,var(--rc-teal) 11%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-teal) 26%,transparent);
  color: var(--rc-teal);
}

.dsrc-qr-copy-btn.is-copied svg {
  color: var(--rc-teal);
}

.dsrc-pairing-empty {
  margin: auto 0;
  padding: 20px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  text-align: center;
  color: var(--rc-muted);
}

.dsrc-pairing-empty svg { width: 102px; margin-bottom: 8px; }
.dsrc-pairing-empty h3 { color: var(--rc-ink); }
.dsrc-pairing-empty p { font-size: 12.5px; text-wrap: balance; }

.dsrc-nic-popover {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  left: auto;
  z-index: 40;
  width: min(254px,100cqi);
  max-height: min(240px,55dvh);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
  border-radius: 14px;
  background: var(--rc-paper);
  box-shadow: var(--rc-popover-shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsrc-nic-pop-head {
  font-size: 12px;
  font-weight: 550;
  color: var(--rc-muted);
  padding: 5px 9px 4px;
  text-align: left;
}

.dsrc-nic-pop-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 9px;
  border: 0;
  background: transparent;
  color: var(--rc-ink);
  width: 100%;
  text-align: left;
  cursor: pointer;
  font-size: 12px;
  transition: background .12s ease;
}

.dsrc-nic-pop-item:hover {
  background: color-mix(in srgb,var(--rc-ink) 5%,transparent);
}

.dsrc-nic-pop-item.is-active {
  background: color-mix(in srgb,var(--rc-accent) 9%,transparent);
}

.dsrc-nic-pop-ip {
  overflow-wrap: anywhere;
  min-width: 0;
  font-family: ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  font-size: 12px;
  font-weight: 550;
  color: var(--rc-ink);
}

.dsrc-nic-pop-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.dsrc-nic-badge {
  font-family: inherit;
  font-size: 10px;
  font-weight: 550;
  line-height: 16px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-nic-badge[data-kind=lan] {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
}

.dsrc-nic-pop-check {
  color: var(--rc-accent-text);
  font-weight: 700;
  font-size: 12px;
}

.dsrc-switch-label {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
  font-size: 12.5px;
  color: var(--rc-muted);
  user-select: none;
}

.dsrc-switch {
  position: relative;
  width: 34px;
  height: 20px;
  border-radius: 999px;
  background: color-mix(in srgb,var(--rc-ink) 18%,transparent);
  transition: background .18s ease;
  flex: none;
}

.dsrc-switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(0,0,0,.2);
  transition: transform .2s cubic-bezier(.34,1.56,.64,1);
}

.dsrc-switch-label input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.dsrc-switch-label input:checked+.dsrc-switch {
  background: var(--rc-teal);
}

.dsrc-switch-label input:checked+.dsrc-switch::after {
  transform: translateX(14px);
}

.dsrc-switch-label input:disabled+.dsrc-switch {
  opacity: .45;
}

.dsrc-switch-label input:focus-visible+.dsrc-switch {
  outline: 2px solid var(--rc-accent);
  outline-offset: 2px;
}

.dsrc-right-public-bar {
  flex: none;
  border: 0;
  border-bottom: 1px solid var(--rc-hairline);
  border-radius: 0;
  padding: 13px 18px;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dsrc-right-public-notice {
  flex: none;
  padding: 10px 20px 0;
}

.dsrc-right-public-notice .dsrc-inline-notice {
  margin-top: 0;
}

.dsrc-public-lead {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dsrc-sf-badge {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--rc-fill);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  flex: none;
}

.dsrc-sf-badge.is-live {
  color: var(--rc-teal);
  background: color-mix(in srgb,var(--rc-teal) 10%,var(--rc-paper));
}

.dsrc-sf-badge svg {
  width: 15px;
  height: 15px;
}

.dsrc-right-public-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsrc-right-public-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-right-public-sub {
  font-size: 12px;
  color: var(--rc-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-summary-cta {
  border: 1px solid var(--rc-cta-border);
  border-radius: 8px;
  min-height: 32px;
  padding: 5px 12px;
  background: var(--rc-cta-bg);
  color: var(--rc-cta-ink);
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  flex: none;
  box-shadow: none;
  transition: border-color .15s,background .15s,color .15s;
}

.dsrc-summary-cta:hover:not(:disabled) {
  background: var(--rc-cta-hover-bg);
  border-color: var(--rc-cta-hover-border);
  color: var(--rc-cta-hover-ink);
}

.dsrc-device-card .dsrc-card-head {
  gap: 6px;
  flex-wrap: wrap;
  flex: none;
}

.dsrc-device-card .dsrc-card-head h3 { margin-right: 2px; }
.dsrc-device-card .dsrc-ghost-sm { padding: 4px 6px; min-height: 30px; }
.dsrc-device-card .dsrc-revoke:hover:not(:disabled),
.dsrc-device-card .dsrc-revoke:focus-visible {
  color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 8%,transparent);
}

.dsrc-right-devices {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 15px 18px 16px;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsrc-device-card {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.dsrc-fp-inline {
  margin-top: 8px;
  padding: 8px 11px;
  border: 0;
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-ink) 4%,transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: none;
  animation: dsrc-fade-slide .16s ease;
}

.dsrc-fp-inline code {
  font: 11px/1.5 ui-monospace,Consolas,monospace;
  color: var(--rc-ink);
  word-break: break-all;
}

.dsrc-requests {
  border: 1px solid color-mix(in srgb,var(--rc-warm) 36%,var(--rc-line));
  border-radius: 12px;
  padding: 10px 12px;
  background: linear-gradient(140deg,var(--rc-warm-soft),var(--rc-paper) 72%);
  flex: none;
}

.dsrc-device {
  padding: 11px 0 0;
  margin-top: 10px;
  border-top: 1px solid var(--rc-hairline);
}

.dsrc-device-main {
  flex: 1;
  min-width: 0;
}

.dsrc-device-name {
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}

.dsrc-fingerprint-callout {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb,var(--rc-warm) 28%,var(--rc-line));
  border-radius: 8px;
  background: var(--rc-warm-soft);
  max-width: 100%;
}

.dsrc-fingerprint-callout code {
  font: 11px/17px ui-monospace,Consolas,monospace;
  color: var(--rc-ink);
  font-weight: 600;
  overflow-wrap: anywhere;
}

/* Unified scrollable device list with pinned pending rows */
.dsrc-pending-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  background: color-mix(in srgb,var(--rc-accent) 13%,transparent);
  color: var(--rc-accent-text);
  font-size: 12px;
  font-weight: 580;
  line-height: 1.5;
  flex: none;
}

.dsrc-pending-badge::before {
  content: '';
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--rc-accent);
}

.dsrc-device-list {
  margin: 8px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb,var(--rc-muted) 32%,transparent) transparent;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.dsrc-device-list::-webkit-scrollbar {
  width: 5px;
}

.dsrc-device-list::-webkit-scrollbar-track {
  background: transparent;
}

.dsrc-device-list::-webkit-scrollbar-thumb {
  background: color-mix(in srgb,var(--rc-muted) 28%,transparent);
  border-radius: 999px;
}

.dsrc-device-list::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb,var(--rc-muted) 48%,transparent);
}

.dsrc-device-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid var(--rc-hairline);
  border-radius: 11px;
  padding: 10px 12px;
  background: var(--rc-fill);
  transition: background .14s ease;
}

.dsrc-device-row:hover:not(.is-pending) {
  background: color-mix(in srgb,var(--rc-ink) 4%,var(--rc-fill));
}

.dsrc-device-row.is-offline {
  opacity: .6;
}

.dsrc-device-row.is-pending {
  border-radius: 10px;
  margin-bottom: 4px;
  background: color-mix(in srgb,var(--rc-accent) 6.5%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-accent) 22%,var(--rc-hairline));
}

.dsrc-device-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.dsrc-dev-glyph {
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: color-mix(in srgb,var(--rc-ink) 4%,transparent);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  flex: none;
}

.dsrc-dev-glyph.is-online {
  background: color-mix(in srgb,var(--rc-ink) 4%,transparent);
  color: var(--rc-muted);
}

.dsrc-dev-glyph.is-pending {
  background: color-mix(in srgb,var(--rc-accent) 14%,var(--rc-paper));
  color: var(--rc-accent-text);
}

.dsrc-dev-glyph svg {
  width: 15px;
  height: 15px;
}

.dsrc-dev-glyph-dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: var(--rc-teal);
  border: 2px solid var(--rc-paper);
}

.dsrc-dev-glyph-dot.is-pending {
  background: var(--rc-accent);
}

.dsrc-device-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 6px;
  min-width: 0;
}

.dsrc-pending-info {
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
}

.dsrc-pending-sub {
  font-size: 12px;
  color: var(--rc-muted);
  line-height: 1.3;
}

.dsrc-pending-fp {
  font: 10.5px/1.35 ui-monospace,Consolas,monospace;
  color: var(--rc-ink);
  opacity: .82;
  overflow-wrap: anywhere;
}

.dsrc-pending-ops {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.dsrc-pending-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--rc-line);
  background: var(--rc-paper);
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 550;
  white-space: nowrap;
  transition: background .15s ease,color .15s ease,border-color .15s ease,filter .15s ease;
}

.dsrc-pending-btn:hover:not(:disabled) {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-pending-btn.is-approve {
  border-color: transparent;
  background: var(--rc-action);
  color: #ffffff;
}

.dsrc-pending-btn.is-approve:hover:not(:disabled) {
  filter: brightness(1.06);
  color: #ffffff;
}

.dsrc-device-info strong {
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.dsrc-device-right {
  display: inline-flex;
  align-items: center;
  gap: 0;
  flex: none;
}

.dsrc-device-meta-right {
  font-size: 12px;
  color: var(--rc-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsrc-device-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0;
  border-radius: 0;
  font-size: 12px;
  font-weight: 560;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--rc-teal);
  background: transparent;
}

.dsrc-device-pill::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}

.dsrc-device-pill[data-tone="fair"] {
  color: var(--rc-warm);
  background: transparent;
}

.dsrc-device-pill[data-tone="poor"] {
  color: var(--rc-danger);
  background: transparent;
}

.dsrc-icon-ops:not([hidden]) {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
  opacity: 0;
  max-width: 0;
  margin-left: 0;
  overflow: hidden;
  pointer-events: none;
  transition: opacity .16s ease,max-width .18s cubic-bezier(.22,1,.36,1),margin-left .18s cubic-bezier(.22,1,.36,1);
}

.dsrc-device-row:hover .dsrc-icon-ops,
.dsrc-device-row:focus-within .dsrc-icon-ops {
  opacity: 1;
  max-width: 76px;
  margin-left: 6px;
  pointer-events: auto;
}

.dsrc-icon-btn {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--rc-muted);
  transition: background .14s,color .14s,opacity .14s;
}

.dsrc-icon-btn svg {
  width: 14px;
  height: 14px;
}

.dsrc-icon-btn:hover:not(:disabled) {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-icon-btn.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 10%,transparent);
  color: var(--rc-danger);
}

.dsrc-menu-wrap {
  position: relative;
}

.dsrc-menu-pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 45;
  min-width: 156px;
  padding: 5px;
  border-radius: 11px;
  background: var(--rc-paper);
  box-shadow: var(--rc-popover-shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsrc-menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--rc-ink);
  font-size: 12.5px;
  padding: 7px 10px;
  border-radius: 7px;
  text-align: left;
  white-space: nowrap;
}

.dsrc-menu-item svg {
  width: 14px;
  height: 14px;
  color: var(--rc-muted);
  flex: none;
}

.dsrc-menu-item:hover:not(:disabled) {
  background: var(--rc-fill);
}

.dsrc-menu-item.is-danger {
  color: var(--rc-danger);
}

.dsrc-menu-item.is-danger svg {
  color: var(--rc-danger);
}

.dsrc-menu-item.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 9%,transparent);
}

.dsrc-device-time {
  flex-basis: 100%;
  font-size: 12px;
  color: var(--rc-muted);
}

.dsrc-device-ops:not([hidden]) {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.dsrc-rename {
  height: 30px;
  width: 190px;
  max-width: 100%;
  border: 1px solid var(--rc-accent);
  border-radius: 7px;
  background: var(--rc-paper);
  padding: 0 8px;
  font-weight: 600;
}

.dsrc-empty-centered {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 130px;
  color: var(--rc-muted);
  font-size: 12.5px;
  text-align: center;
}

.dsrc-empty-centered .dsrc-note {
  text-wrap: balance;
  margin-top: 0 !important;
}

/* Zero-state pairing onboarding micro-illustration (Apple / Linear calm 3-beat loop) */
.dsrc-onboard {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  min-height: 0;
  padding: 2px 4px 4px;
  gap: 7px;
  text-align: center;
  user-select: none;
}

.dsrc-onboard-stage {
  width: 100%;
  max-width: 232px;
  height: auto;
  display: block;
  overflow: visible;
}

.dsrc-ob-card {
  fill: var(--rc-paper);
  stroke: var(--rc-line);
  stroke-width: 1.25;
}

.dsrc-ob-card-fill {
  fill: var(--rc-paper);
  stroke: none;
}

.dsrc-ob-surface { fill: var(--rc-fill); }
.dsrc-ob-ink { fill: var(--rc-ink); }
.dsrc-ob-muted { fill: var(--rc-muted); }
.dsrc-ob-line { stroke: var(--rc-line); fill: none; }
.dsrc-ob-accent-stroke { stroke: var(--rc-accent); fill: none; }
.dsrc-ob-teal-fill { fill: var(--rc-teal); }
.dsrc-ob-teal-stroke { stroke: var(--rc-teal); fill: none; }
.dsrc-ob-ink-invert-stroke { stroke: var(--rc-accent-ink); fill: none; }

.dsrc-ob-teal-soft {
  fill: color-mix(in srgb,var(--rc-teal) 14%,var(--rc-paper));
  stroke: color-mix(in srgb,var(--rc-teal) 38%,transparent);
  stroke-width: 1;
}

.dsrc-ob-accent-soft {
  fill: color-mix(in srgb,var(--rc-accent) 13%,var(--rc-paper));
  stroke: color-mix(in srgb,var(--rc-accent) 34%,transparent);
  stroke-width: 1;
}

.dsrc-onboard:not([data-pin]) .ob-scan-beam {
  animation: dsrc-ob-scan-sweep 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-scan-corners {
  animation: dsrc-ob-beat1 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-phone-group {
  animation: dsrc-ob-phone-lift 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-allow-card {
  animation: dsrc-ob-beat2-card 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-allow-check {
  stroke-dasharray: 20;
  stroke-dashoffset: 20;
  animation: dsrc-ob-beat2-check 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-link-arc {
  stroke-dasharray: 4 4;
  animation: dsrc-ob-arc-glow 8s ease-in-out infinite;
}

.dsrc-onboard:not([data-pin]) .ob-chat-1 {
  animation: dsrc-ob-chat-1 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-chat-2 {
  animation: dsrc-ob-chat-2 8s cubic-bezier(.22,1,.36,1) infinite;
}

.dsrc-onboard:not([data-pin]) .ob-chat-pill {
  animation: dsrc-ob-chat-3 8s cubic-bezier(.22,1,.36,1) infinite;
}

@keyframes dsrc-ob-scan-sweep {
  0%, 4% { opacity: 0; transform: translateY(0); }
  10% { opacity: .95; transform: translateY(2px); }
  25% { opacity: .95; transform: translateY(34px); }
  31%, 100% { opacity: 0; transform: translateY(36px); }
}

@keyframes dsrc-ob-beat1 {
  0%, 4% { opacity: .25; }
  10%, 27% { opacity: 1; }
  34%, 100% { opacity: .25; }
}

@keyframes dsrc-ob-phone-lift {
  0%, 5% { transform: translateY(3px); }
  12%, 88% { transform: translateY(0); }
  95%, 100% { transform: translateY(3px); }
}

@keyframes dsrc-ob-beat2-card {
  0%, 30% { opacity: 0; transform: translateY(5px); }
  38%, 62% { opacity: 1; transform: translateY(0); }
  69%, 100% { opacity: 0; transform: translateY(-2px); }
}

@keyframes dsrc-ob-beat2-check {
  0%, 41% { stroke-dashoffset: 20; opacity: 0; }
  44% { opacity: 1; }
  52%, 62% { stroke-dashoffset: 0; opacity: 1; }
  69%, 100% { stroke-dashoffset: 0; opacity: 0; }
}

@keyframes dsrc-ob-arc-glow {
  0%, 34% { opacity: .16; }
  46%, 82% { opacity: .78; }
  92%, 100% { opacity: .16; }
}

@keyframes dsrc-ob-chat-1 {
  0%, 62% { opacity: 0; transform: translateY(5px); }
  69%, 90% { opacity: 1; transform: translateY(0); }
  97%, 100% { opacity: 0; transform: translateY(0); }
}

@keyframes dsrc-ob-chat-2 {
  0%, 66% { opacity: 0; transform: translateY(5px); }
  73%, 90% { opacity: 1; transform: translateY(0); }
  97%, 100% { opacity: 0; transform: translateY(0); }
}

@keyframes dsrc-ob-chat-3 {
  0%, 71% { opacity: 0; transform: translateY(4px); }
  78%, 90% { opacity: 1; transform: translateY(0); }
  97%, 100% { opacity: 0; transform: translateY(0); }
}

.dsrc-onboard[data-pin="1"] .ob-scan-beam { opacity: .9; transform: translateY(18px); }
.dsrc-onboard[data-pin="1"] .ob-scan-corners { opacity: 1; }
.dsrc-onboard[data-pin="1"] .ob-allow-card,
.dsrc-onboard[data-pin="1"] .ob-chat-1,
.dsrc-onboard[data-pin="1"] .ob-chat-2,
.dsrc-onboard[data-pin="1"] .ob-chat-pill { opacity: 0; }
.dsrc-onboard[data-pin="1"] .ob-link-arc { opacity: .2; }

.dsrc-onboard[data-pin="2"] .ob-scan-beam { opacity: 0; }
.dsrc-onboard[data-pin="2"] .ob-scan-corners { opacity: .25; }
.dsrc-onboard[data-pin="2"] .ob-allow-card { opacity: 1; transform: none; }
.dsrc-onboard[data-pin="2"] .ob-allow-check { stroke-dashoffset: 0; opacity: 1; }
.dsrc-onboard[data-pin="2"] .ob-link-arc { opacity: .78; }
.dsrc-onboard[data-pin="2"] .ob-chat-1,
.dsrc-onboard[data-pin="2"] .ob-chat-2,
.dsrc-onboard[data-pin="2"] .ob-chat-pill { opacity: 0; }

.dsrc-onboard[data-pin="3"] .ob-scan-beam { opacity: 0; }
.dsrc-onboard[data-pin="3"] .ob-scan-corners { opacity: .25; }
.dsrc-onboard[data-pin="3"] .ob-allow-card { opacity: 0; }
.dsrc-onboard[data-pin="3"] .ob-link-arc { opacity: .75; }
.dsrc-onboard[data-pin="3"] .ob-chat-1,
.dsrc-onboard[data-pin="3"] .ob-chat-2,
.dsrc-onboard[data-pin="3"] .ob-chat-pill { opacity: 1; transform: none; }

.dsrc-onboard-steps {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.dsrc-onboard-step {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 1.35;
  white-space: nowrap;
  cursor: pointer;
  transition: background .25s ease,color .25s ease,border-color .25s ease;
}

.dsrc-onboard-step:hover {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-onboard-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: var(--rc-fill);
  font-size: 10px;
  font-weight: 600;
  color: var(--rc-muted);
  transition: background .25s ease,color .25s ease;
}

.dsrc-onboard-sep {
  color: var(--rc-line);
  font-size: 12px;
  user-select: none;
}

.dsrc-onboard:not([data-pin]) .dsrc-onboard-step[data-beat="1"] {
  animation: dsrc-ob-step1 8s ease infinite;
}

.dsrc-onboard:not([data-pin]) .dsrc-onboard-step[data-beat="2"] {
  animation: dsrc-ob-step2 8s ease infinite;
}

.dsrc-onboard:not([data-pin]) .dsrc-onboard-step[data-beat="3"] {
  animation: dsrc-ob-step3 8s ease infinite;
}

@keyframes dsrc-ob-step1 {
  0%, 3% { color: var(--rc-muted); background: transparent; border-color: transparent; }
  7%, 29% {
    color: var(--rc-accent-text);
    background: color-mix(in srgb,var(--rc-accent) 10%,transparent);
    border-color: color-mix(in srgb,var(--rc-accent) 24%,transparent);
  }
  34%, 100% { color: var(--rc-muted); background: transparent; border-color: transparent; }
}

@keyframes dsrc-ob-step2 {
  0%, 31% { color: var(--rc-muted); background: transparent; border-color: transparent; }
  36%, 62% {
    color: var(--rc-teal);
    background: color-mix(in srgb,var(--rc-teal) 10%,transparent);
    border-color: color-mix(in srgb,var(--rc-teal) 26%,transparent);
  }
  67%, 100% { color: var(--rc-muted); background: transparent; border-color: transparent; }
}

@keyframes dsrc-ob-step3 {
  0%, 63% { color: var(--rc-muted); background: transparent; border-color: transparent; }
  68%, 92% {
    color: var(--rc-ink);
    background: var(--rc-fill);
    border-color: var(--rc-line);
  }
  97%, 100% { color: var(--rc-muted); background: transparent; border-color: transparent; }
}

.dsrc-onboard-step.is-pinned {
  color: var(--rc-ink);
  background: var(--rc-fill);
  border-color: var(--rc-line);
  font-weight: 550;
}

.dsrc-onboard-step.is-pinned[data-beat="1"] {
  color: var(--rc-accent-text);
  background: color-mix(in srgb,var(--rc-accent) 11%,transparent);
  border-color: color-mix(in srgb,var(--rc-accent) 28%,transparent);
}

.dsrc-onboard-step.is-pinned[data-beat="2"] {
  color: var(--rc-teal);
  background: color-mix(in srgb,var(--rc-teal) 11%,transparent);
  border-color: color-mix(in srgb,var(--rc-teal) 28%,transparent);
}

.dsrc-onboard-note {
  font-size: 12px;
  color: var(--rc-muted);
  line-height: 1.4;
}

@media (prefers-reduced-motion:reduce) {
  .dsrc-onboard *,
  .dsrc-onboard *::before,
  .dsrc-onboard *::after {
    animation: none !important;
    transition: none !important;
  }

  .dsrc-onboard:not([data-pin]) .ob-scan-beam { opacity: 0; }
  .dsrc-onboard:not([data-pin]) .ob-scan-corners { opacity: 1; }
  .dsrc-onboard:not([data-pin]) .ob-phone-group { transform: none; }
  .dsrc-onboard:not([data-pin]) .ob-allow-card { opacity: 1; transform: none; }
  .dsrc-onboard:not([data-pin]) .ob-allow-check { opacity: 1; stroke-dashoffset: 0; }
  .dsrc-onboard:not([data-pin]) .ob-link-arc { opacity: .6; }
  .dsrc-onboard:not([data-pin]) .ob-chat-1,
  .dsrc-onboard:not([data-pin]) .ob-chat-2,
  .dsrc-onboard:not([data-pin]) .ob-chat-pill { opacity: 1; transform: none; }
  .dsrc-onboard:not([data-pin]) .dsrc-onboard-step { opacity: 1; }
}

/* Mobile avatar & latency pill */
.dsrc-avatar-mini {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 650;
  background: color-mix(in srgb,var(--tone) 13%,transparent);
  color: var(--tone);
  flex: none;
}

.dsrc-avatar-mini[data-tone=indigo] { --tone: var(--rc-indigo); }
.dsrc-avatar-mini[data-tone=teal] { --tone: var(--rc-teal); }
.dsrc-avatar-mini[data-tone=violet] { --tone: var(--rc-violet); }
.dsrc-avatar-mini[data-tone=warm] { --tone: var(--rc-warm); }

.dsrc-latency-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 18px;
  font-weight: 550;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.dsrc-latency-pill[data-tone="good"] {
  color: var(--rc-teal);
  background: var(--rc-teal-soft);
}

.dsrc-latency-pill[data-tone="fair"] {
  color: var(--rc-warm);
  background: var(--rc-warm-soft);
}

.dsrc-latency-pill[data-tone="poor"] {
  color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 10%,var(--rc-paper));
}
`
