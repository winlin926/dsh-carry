export const connect = `
.dsrc-pairing {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-width: 0;
}

.dsrc-qr-code {
  width: min(192px,100%);
  padding: 10px;
  border-radius: 16px;
  background: #fff;
  border: 1px solid color-mix(in srgb,var(--rc-ink) 7%,transparent);
  box-shadow: 0 2px 10px rgba(16,20,32,.04);
}

.dsrc-qr-code img {
  width: 100%;
  aspect-ratio: 1;
  display: block;
  image-rendering: pixelated;
}

.dsrc-pairing-empty {
  min-height: 210px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  text-align: center;
  color: var(--rc-muted);
}

.dsrc-pairing-empty svg { width: 106px; margin-bottom: 12px; }
.dsrc-pairing-empty h3 { color: var(--rc-ink); }
.dsrc-pairing-empty p { font-size: 12.5px; text-wrap: balance; }

.dsrc-qr-caption {
  color: var(--rc-muted);
  font-size: 12.5px;
  text-align: center;
  line-height: 1.4;
}

.dsrc-qr-cta-single {
  width: min(192px,100%);
  min-height: 36px;
  border-radius: 10px;
}

.dsrc-qr-cta-single .dsrc-inline-icon {
  width: 15px;
  height: 15px;
  opacity: 1;
}

.dsrc-qr-sublinks {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin-top: -2px;
}

.dsrc-qr-sublink {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12px;
  padding: 3px 7px;
  border-radius: 6px;
  transition: color .14s,background .14s;
  white-space: nowrap;
}

.dsrc-qr-sublink:hover:not(:disabled),
.dsrc-qr-sublink[aria-expanded=true] {
  color: var(--rc-ink);
  background: var(--rc-fill);
}

.dsrc-qr-sublink svg {
  width: 12.5px;
  height: 12.5px;
  flex: none;
  opacity: .8;
}

.dsrc-nic-trigger[aria-expanded=true] svg { transform: rotate(180deg); }

.dsrc-qr-subdot {
  color: color-mix(in srgb,var(--rc-muted) 45%,transparent);
  font-size: 11px;
  user-select: none;
}

.dsrc-nic-popover {
  position: absolute;
  bottom: calc(100% + 8px);
  top: auto;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  width: min(254px,100cqi);
  max-height: min(280px,55dvh);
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
  font-size: 11px;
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

.dsrc-qr-actions {
  display: grid;
  grid-template-columns: minmax(0,1fr) auto;
  gap: 8px;
  width: min(204px,100%);
}

.dsrc-qr-actions .dsrc-button { min-height: 36px; padding-inline: 9px; }
.dsrc-qr-actions .dsrc-inline-icon { width: 15px; height: 15px; opacity: 1; }
.dsrc-qr-actions .dsrc-refresh-qr { aspect-ratio: 1; color: var(--rc-muted); }
.dsrc-qr-actions .dsrc-copy-link { white-space: normal; }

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
  border: 1px solid color-mix(in srgb,var(--rc-line) 55%,transparent);
  border-radius: 12px;
  padding: 13px 14px;
  background: color-mix(in srgb,var(--rc-ink) 3.2%,transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dsrc-public-lead {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.dsrc-sf-badge {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--rc-paper);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  flex: none;
  box-shadow: 0 1px 2px rgba(0,0,0,.05);
}

.dsrc-sf-badge.is-live {
  color: var(--rc-teal);
  background: color-mix(in srgb,var(--rc-teal) 10%,var(--rc-paper));
}

.dsrc-sf-badge svg {
  width: 16px;
  height: 16px;
}

.dsrc-right-public-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsrc-right-public-title {
  font-size: 13px;
  font-weight: 550;
  color: var(--rc-ink);
}

.dsrc-right-public-sub {
  font-size: 12px;
  color: var(--rc-muted);
  overflow-wrap: anywhere;
}

.dsrc-summary-cta {
  border: 1px solid var(--rc-hairline);
  border-radius: 8px;
  padding: 6px 12px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
  flex: none;
  box-shadow: 0 1px 2px rgba(0,0,0,.03);
  transition: border-color .15s,background .15s;
}

.dsrc-summary-cta:hover:not(:disabled) {
  background: var(--rc-fill);
  border-color: color-mix(in srgb,var(--rc-ink) 22%,var(--rc-line));
}

.dsrc-device-card .dsrc-card-head {
  gap: 5px;
  flex-wrap: wrap;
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
  gap: 14px;
  flex: 1;
  min-width: 0;
}

.dsrc-device-card {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.dsrc-fp-inline {
  margin-top: 10px;
  padding: 9px 12px;
  border: 0;
  border-radius: 11px;
  background: color-mix(in srgb,var(--rc-ink) 4%,transparent);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  animation: dsrc-fade-slide .16s ease;
}

.dsrc-fp-inline code {
  font: 11px/1.5 ui-monospace,Consolas,monospace;
  color: var(--rc-ink);
  word-break: break-all;
}

.dsrc-requests {
  border: 1px solid color-mix(in srgb,var(--rc-warm) 36%,var(--rc-line));
  border-radius: 14px;
  padding: 13px 14px;
  background: linear-gradient(140deg,var(--rc-warm-soft),var(--rc-paper) 72%);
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

.dsrc-device-list {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 0;
  max-height: 256px;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb,var(--rc-ink) 18%,transparent) transparent;
  border-radius: 12px;
  background: color-mix(in srgb,var(--rc-ink) 2.4%,transparent);
  border: 1px solid color-mix(in srgb,var(--rc-line) 55%,transparent);
  padding: 2px;
}

.dsrc-device-row {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 0;
  border-radius: 9px;
  padding: 10px;
  background: transparent;
  transition: background .15s ease,box-shadow .15s ease;
}

.dsrc-device-row + .dsrc-device-row::before {
  content: '';
  position: absolute;
  top: 0;
  left: 52px;
  right: 10px;
  height: 1px;
  background: color-mix(in srgb,var(--rc-line) 65%,transparent);
}

.dsrc-device-row:hover {
  background: var(--rc-paper);
  box-shadow: 0 1px 3px rgba(0,0,0,.04);
}

.dsrc-device-row:hover::before,
.dsrc-device-row:hover + .dsrc-device-row::before {
  opacity: 0;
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
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-ink) 4%,transparent);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  flex: none;
}

.dsrc-dev-glyph.is-online {
  background: color-mix(in srgb,var(--rc-teal) 10%,transparent);
  color: var(--rc-teal);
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

.dsrc-device-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 3px 6px;
  min-width: 0;
}

.dsrc-device-info strong {
  font-size: 13px;
  font-weight: 550;
  overflow-wrap: anywhere;
}

.dsrc-device-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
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
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 550;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--rc-teal);
  background: color-mix(in srgb,var(--rc-teal) 9%,transparent);
}

.dsrc-device-pill[data-tone="fair"] {
  color: var(--rc-warm);
  background: color-mix(in srgb,var(--rc-warm) 11%,transparent);
}

.dsrc-device-pill[data-tone="poor"] {
  color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 10%,transparent);
}

.dsrc-icon-ops:not([hidden]) {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
  opacity: .45;
  transition: opacity .15s;
}

.dsrc-device-row:hover .dsrc-icon-ops,
.dsrc-device-row:focus-within .dsrc-icon-ops {
  opacity: 1;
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
