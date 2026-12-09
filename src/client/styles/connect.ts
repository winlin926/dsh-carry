export const connect = `
/* Unified 2-Column Borderless Apple Sheet (Tab 1: Connection & Devices) */
.dsrc-unified-home {
  display: grid;
  grid-template-columns: 282px minmax(0,1fr);
  gap: 0;
  margin-top: 16px;
  border: 0;
  border-radius: 22px;
  background: var(--rc-paper);
  box-shadow: var(--rc-sheet-shadow);
  overflow: visible;
  align-items: stretch;
}

.dsrc-unified-home.dsrc-unified-loading {
  grid-template-columns: 1fr;
}

/* Left Zone: Soft Tonal Stage */
.dsrc-unified-left {
  padding: 22px 22px 20px;
  border: 0;
  border-radius: 22px 0 0 22px;
  background: var(--rc-left-stage-bg);
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}

.dsrc-qr-vertical {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  width: 100%;
  min-width: 0;
}

.dsrc-qr-top-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dsrc-hero-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-hero-status strong {
  font-size: 14.5px;
  font-weight: 650;
  letter-spacing: -.015em;
}

.dsrc-hero-online-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: var(--rc-teal);
  box-shadow: 0 0 0 3px color-mix(in srgb,var(--rc-teal) 18%,transparent);
}

.dsrc-hero-online-dot.is-off {
  background: color-mix(in srgb,var(--rc-muted) 45%,transparent);
  box-shadow: none;
}

.dsrc-hero-qr-box {
  position: relative;
  width: 184px;
  height: 184px;
  flex: none;
  border: 0;
  border-radius: 18px;
  background: #ffffff;
  box-shadow: 0 4px 20px rgba(0,0,0,.055);
  display: grid;
  place-items: center;
  padding: 11px;
  margin-top: 2px;
  overflow: hidden;
  transition: transform .2s ease,box-shadow .2s ease;
}

.dsrc-hero-qr-box:hover {
  transform: translateY(-1px);
  box-shadow: 0 8px 24px rgba(25,30,45,.09);
}

.dsrc-hero-qr-box img {
  width: 100%;
  height: 100%;
  display: block;
}

.dsrc-placeholder {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  text-align: center;
  padding: 8px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--rc-muted);
  border-radius: 10px;
  background: repeating-linear-gradient(135deg,color-mix(in srgb,var(--rc-ink) 5%,var(--rc-paper)) 0 7px,color-mix(in srgb,var(--rc-ink) 2%,var(--rc-paper)) 7px 14px);
}

/* Caption Row + Floating Apple NIC Popover (zero layout shift) */
.dsrc-qr-caption-row {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: -4px;
  font-size: 12px;
  color: var(--rc-muted);
  flex-wrap: wrap;
}

.dsrc-nic-trigger {
  border: 0;
  background: color-mix(in srgb,var(--rc-ink) 5%,transparent);
  color: var(--rc-ink);
  font: 500 11.5px/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  padding: 3px 8px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: background .15s ease,color .15s ease;
}

.dsrc-nic-trigger:hover,
.dsrc-nic-trigger[aria-expanded="true"] {
  background: color-mix(in srgb,var(--rc-ink) 9.5%,transparent);
}

.dsrc-nic-popover {
  position: absolute;
  bottom: calc(100% + 8px);
  top: auto;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  min-width: 264px;
  padding: 6px;
  border-radius: 14px;
  background: var(--rc-paper);
  box-shadow: var(--rc-popover-shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
  animation: dsrc-fade-slide .15s ease;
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
  color: var(--rc-accent);
  font-weight: 700;
  font-size: 12px;
}

.dsrc-qr-actions-centered {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  width: 100%;
  margin-top: 2px;
}

.dsrc-qr-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-top: 4px;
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
  background: var(--rc-accent);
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

/* Right Zone: Quick Public Bar + Devices */
.dsrc-unified-right {
  border: 0;
  padding: 22px 24px 20px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
  background: transparent;
}

.dsrc-right-public-bar {
  border: 0;
  border-radius: 14px;
  padding: 14px 16px;
  background: var(--rc-public-bar-bg);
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
  border-radius: 10px;
  background: var(--rc-paper);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  flex: none;
  box-shadow: 0 1px 3px rgba(0,0,0,.045);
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
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-right-public-sub {
  font-size: 12px;
  color: var(--rc-muted);
  overflow-wrap: anywhere;
}

.dsrc-summary-cta {
  display: inline-flex;
  align-items: center;
  border: 0;
  border-radius: 10px;
  padding: 7px 14px;
  background: var(--rc-paper);
  color: var(--rc-accent);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  flex: none;
  box-shadow: 0 1px 4px rgba(0,0,0,.065);
  transition: background .15s ease,color .15s ease,box-shadow .15s ease,transform .12s ease;
}

.dsrc-summary-cta:hover:not(:disabled) {
  background: var(--rc-accent);
  color: #ffffff;
  box-shadow: 0 3px 10px color-mix(in srgb,var(--rc-accent) 28%,transparent);
}

/* Right Devices & Requests */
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
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 256px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb,var(--rc-ink) 18%,transparent) transparent;
  padding: 2px 0;
}

.dsrc-device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border: 0;
  border-radius: 12px;
  padding: 10px 12px;
  background: transparent;
  transition: background .15s ease;
}

.dsrc-device-row:hover {
  background: color-mix(in srgb,var(--rc-ink) 3.4%,transparent);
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
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-ink) 4%,transparent);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  flex: none;
}

.dsrc-dev-glyph.is-online {
  background: color-mix(in srgb,var(--rc-teal) 9%,transparent);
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
  font-weight: 600;
  overflow-wrap: anywhere;
}

.dsrc-device-time {
  flex-basis: 100%;
  font-size: 11.5px;
  color: var(--rc-muted);
}

.dsrc-device-ops {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  opacity: .62;
  transition: opacity .15s ease;
}

.dsrc-device-row:hover .dsrc-device-ops,
.dsrc-device-ops:focus-within {
  opacity: 1;
}

@media (hover: none) {
  .dsrc-device-ops {
    opacity: 1;
  }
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
