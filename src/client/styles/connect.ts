export const connect = `
/* connect tab: hero card with the pairing code */
.dsrc-hero-card {
  padding: 18px 20px;
  border-radius: 16px;
  border: 1px solid color-mix(in srgb,var(--rc-indigo) 16%,var(--rc-line));
  background: linear-gradient(145deg,color-mix(in srgb,var(--rc-indigo) 5%,var(--rc-paper)),var(--rc-paper) 55%,color-mix(in srgb,var(--rc-teal) 4%,var(--rc-paper)) 100%);
  box-shadow: 0 4px 20px rgba(24,32,56,.04);
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}

.dsrc-hero-grid {
  display: grid;
  grid-template-columns: 148px minmax(0,1fr);
  gap: 20px;
  align-items: center;
}

.dsrc-hero-qr-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.dsrc-hero-qr-box {
  width: 148px;
  height: 148px;
  flex: none;
  border-radius: 13px;
  background: #fff;
  border: 1px solid rgba(25,30,45,.09);
  box-shadow: 0 6px 18px rgba(25,30,45,.06);
  display: grid;
  place-items: center;
  padding: 8px;
  overflow: hidden;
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
  padding: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--rc-muted);
  background: repeating-linear-gradient(135deg,color-mix(in srgb,var(--rc-ink) 4%,var(--rc-paper)) 0 7px,color-mix(in srgb,var(--rc-ink) 2%,var(--rc-paper)) 7px 14px);
}

.dsrc-hero-qr-foot {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  width: 100%;
  font-size: 11.5px;
  color: var(--rc-muted);
  text-align: center;
}

.dsrc-hero-qr-foot>[aria-hidden=true] {
  opacity: .4;
}

.dsrc-hero-main {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.dsrc-hero-main .dsrc-inline-notice {
  margin-top: 0;
}

.dsrc-hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dsrc-hero-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}

.dsrc-hero-status strong {
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -.015em;
}

.dsrc-url-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 6px 6px 12px;
  border: 1px solid var(--rc-line);
  border-radius: 11px;
  background: color-mix(in srgb,var(--rc-paper) 82%,var(--rc-fill));
  min-width: 0;
}

.dsrc-url-bar code {
  flex: 1;
  min-width: 0;
  font: 12px/20px ui-monospace,Consolas,monospace;
  color: var(--rc-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-url-bar code.dsrc-url-placeholder {
  font-family: inherit;
  white-space: normal;
}

.dsrc-url-bar .dsrc-button {
  min-height: 30px;
  padding: 3px 12px;
  font-size: 12px;
  border-radius: 8px;
  background: var(--rc-paper);
}

.dsrc-hero-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.dsrc-hero-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 2px;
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
  transition: background .16s;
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
  background: #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,.2);
  transition: transform .16s;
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

.dsrc-nic-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px dashed var(--rc-line);
}

.dsrc-nic-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.dsrc-nic-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: 1px solid var(--rc-line);
  background: var(--rc-paper);
  color: var(--rc-ink);
  border-radius: 9px;
  padding: 4px 10px;
  font: 11.5px/18px ui-monospace,Consolas,monospace;
  transition: border-color .14s,color .14s,background .14s;
}

.dsrc-nic-chip:hover:not(:disabled) {
  border-color: var(--rc-accent);
  background: var(--rc-fill);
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

/* connect tab: pairing requests above the authorized devices */
.dsrc-device-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.dsrc-device-stack>.dsrc-device-card {
  flex: 1;
}

.dsrc-requests {
  border-color: color-mix(in srgb,var(--rc-warm) 38%,var(--rc-line));
  background: linear-gradient(140deg,var(--rc-warm-soft),var(--rc-paper) 72%);
}

.dsrc-device {
  padding: 11px 0;
  border-top: 1px solid var(--rc-line);
}

.dsrc-requests>.dsrc-device {
  margin-top: 10px;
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

.dsrc-rename {
  height: 32px;
  width: 220px;
  max-width: 100%;
  border: 1px solid var(--rc-accent);
  border-radius: 8px;
  background: var(--rc-paper);
  padding: 0 8px;
  font-weight: 600;
}

.dsrc-device-card {
  display: flex;
  flex-direction: column;
  padding: 16px 20px;
  border-radius: 14px;
}

.dsrc-device-list {
  max-height: 204px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: color-mix(in srgb,var(--rc-ink) 18%,transparent) transparent;
}

.dsrc-device-list::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.dsrc-device-list::-webkit-scrollbar-track {
  background: transparent;
}

.dsrc-device-list::-webkit-scrollbar-thumb {
  background: color-mix(in srgb,var(--rc-ink) 16%,transparent);
  border-radius: 999px;
}

.dsrc-device-list::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb,var(--rc-ink) 30%,transparent);
}

.dsrc-device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 0;
  border-top: 1px solid var(--rc-line);
}

.dsrc-device-list>.dsrc-device-row:first-child {
  margin-top: 10px;
}

.dsrc-device-list>.dsrc-device-row:last-child {
  padding-bottom: 0;
}

.dsrc-device-left {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  flex: 1;
}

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

.dsrc-avatar-mini[data-tone=indigo] {
  --tone: var(--rc-indigo);
}

.dsrc-avatar-mini[data-tone=teal] {
  --tone: var(--rc-teal);
}

.dsrc-avatar-mini[data-tone=violet] {
  --tone: var(--rc-violet);
}

.dsrc-avatar-mini[data-tone=warm] {
  --tone: var(--rc-warm);
}

.dsrc-device-info {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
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
}

.dsrc-device-card>.dsrc-inline-notice {
  margin-top: 12px;
}

.dsrc-empty-centered {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 112px;
  color: var(--rc-muted);
  font-size: 12.5px;
  text-align: center;
}

.dsrc-empty-centered .dsrc-note {
  margin-top: 0 !important;
}

/* connect tab: bento row with the public summary and this host */
.dsrc-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 12px;
}

.dsrc-stack>* {
  margin-top: 0;
}

.dsrc-bento-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 20px;
  border-radius: 14px;
}

.dsrc-bento-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 10px;
  flex-wrap: wrap;
}

.dsrc-kv-grid {
  display: grid;
  grid-template-columns: repeat(3,minmax(0,1fr));
  gap: 10px;
  margin: 0;
}

.dsrc-kv-box {
  padding: 9px 11px;
  border-radius: 10px;
  background: var(--rc-fill);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsrc-kv-label {
  font-size: 11px;
  color: var(--rc-muted);
}

.dsrc-kv-val {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--rc-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-kv-val[data-tone=neutral] {
  color: var(--rc-muted);
}

.dsrc-kv-val[data-tone=ok] {
  color: var(--rc-success);
}

.dsrc-kv-val[data-tone=warn] {
  color: var(--rc-warning);
}

.dsrc-kv-val[data-tone=danger] {
  color: var(--rc-danger);
}

.dsrc-host-rows {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dsrc-host-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 12px;
  min-width: 0;
}

.dsrc-host-row .dsrc-kv-label {
  flex: none;
}

.dsrc-host-val {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex-wrap: nowrap;
  color: var(--rc-ink);
  font-weight: 500;
}

.dsrc-host-val .dsrc-action-with-feedback {
  flex: none;
}

.dsrc-host-val code {
  min-width: 0;
  font: 11.5px/18px ui-monospace,Consolas,monospace;
  color: var(--rc-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-summary-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dsrc-summary-scope {
  font-size: 13px;
  line-height: 1.55;
  color: var(--rc-ink);
}

.dsrc-summary-cta {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  padding: 8px 13px;
  border: 1px solid color-mix(in srgb,var(--rc-accent) 28%,var(--rc-line));
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-accent) 8%,var(--rc-paper));
  color: var(--rc-accent);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.4;
  text-align: left;
  transition: background .14s,border-color .14s;
}

.dsrc-summary-cta:hover {
  background: color-mix(in srgb,var(--rc-accent) 14%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-accent) 45%,var(--rc-line));
}

.dsrc-host-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-host-alias-input {
  height: 28px;
  width: 176px;
  font-size: 12.5px;
}

.dsrc-fingerprint-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--rc-hairline);
  border-radius: 9px;
  background: var(--rc-fill);
  min-width: 0;
}

.dsrc-fingerprint-box code {
  min-width: 0;
  font: 11px/18px ui-monospace,Consolas,monospace;
  color: var(--rc-ink);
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

.dsrc-update-status {
  margin: 0;
  font-size: 12px;
  color: var(--rc-muted);
  overflow-wrap: anywhere;
}

.dsrc-update-status[data-tone=ok] {
  color: var(--rc-success);
  font-weight: 600;
}

.dsrc-update-status[data-tone=warn] {
  color: var(--rc-warm);
  font-weight: 600;
}

.dsrc-update-status[data-tone=danger] {
  color: var(--rc-danger);
  font-weight: 600;
}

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

.dsrc-latency-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
}

.dsrc-latency-ms {
  font-variant-numeric: tabular-nums;
}

.dsrc-latency-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.dsrc-switch-host-link {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 0 2px;
  color: var(--rc-accent);
  font-size: 12.5px;
  font-weight: 550;
  text-decoration: none;
  white-space: nowrap;
  flex: none;
}

.dsrc-switch-host-link:hover {
  opacity: .75;
}
`
