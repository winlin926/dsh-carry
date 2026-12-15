export const publicToolbar = `
.dsrc-net-panel {
  margin-top: 14px;
  border: 1px solid var(--rc-hairline);
  border-radius: 16px;
  background: var(--rc-paper);
  box-shadow: var(--rc-sheet-shadow);
  overflow: hidden;
}

.dsrc-net-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  min-height: 70px;
  padding: 14px 20px;
  border-radius: 0;
  border-bottom: 1px solid var(--rc-hairline);
  background: color-mix(in srgb,var(--rc-ink) 1.6%,var(--rc-paper));
}

.dsrc-net-panel .dsrc-net-hero .dsrc-primary {
  background: var(--rc-cta-bg);
  border: 1px solid var(--rc-cta-border);
  color: var(--rc-cta-ink) !important;
  box-shadow: none;
}

.dsrc-net-panel .dsrc-net-hero .dsrc-primary:hover:not(:disabled) {
  background: var(--rc-cta-hover-bg);
  border-color: var(--rc-cta-hover-border);
  color: var(--rc-cta-hover-ink) !important;
  filter: none;
}

.dsrc-net-hero-stats {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
}

.dsrc-net-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsrc-net-stat-label {
  font-size: 11.5px;
  color: var(--rc-muted);
}

.dsrc-net-stat-val {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--rc-ink);
  font-variant-numeric: tabular-nums;
}

.dsrc-net-stat-val.is-ok {
  color: var(--rc-teal);
}

.dsrc-net-hero-url {
  padding: 12px 20px;
  border-bottom: 1px solid var(--rc-hairline);
  background: color-mix(in srgb,var(--rc-ink) 1.6%,var(--rc-paper));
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

.dsrc-url-bar .dsrc-button {
  min-height: 30px;
  padding: 3px 12px;
  font-size: 12px;
  border-radius: 8px;
  background: var(--rc-paper);
}
`

export const publicSettings = `
.dsrc-net-row-bar {
  display: flex;
  align-items: center;
  border-top: 1px solid color-mix(in srgb,var(--rc-ink) 5%,transparent);
  transition: background .14s ease;
}

.dsrc-net-row-bar:hover {
  background: color-mix(in srgb,var(--rc-ink) 3.5%,transparent);
}

.dsrc-net-row-bar.is-open {
  background: color-mix(in srgb,var(--rc-ink) 2.5%,transparent);
}

.dsrc-net-row-bar>.dsrc-quick-switch {
  margin-right: 14px;
  flex: none;
}

.dsrc-net-row {
  flex: 1;
  min-width: 0;
  width: 100%;
  min-height: 60.8px;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 11px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  text-align: left;
  transition: background .14s ease;
}

.dsrc-net-row:hover {
  background: color-mix(in srgb,var(--rc-ink) 2.4%,transparent);
}

.dsrc-net-row-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

.dsrc-net-row-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--rc-ink);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}

.dsrc-net-row-desc {
  font-size: 11.5px;
  font-weight: 420;
  color: var(--rc-muted);
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.dsrc-net-rec-tag {
  display: inline-flex;
  align-items: center;
  height: 17px;
  padding: 0 5.5px;
  border-radius: 999px;
  background: var(--rc-rec-bg);
  color: var(--rc-rec-ink);
  font-size: 10.5px;
  font-weight: 580;
}

.dsrc-net-row-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
  font-size: 12.5px;
  color: var(--rc-muted);
  font-variant-numeric: tabular-nums;
}

.dsrc-net-row-right.is-ok {
  color: var(--rc-teal);
  font-weight: 550;
}

.dsrc-net-row-right.is-fair {
  color: var(--rc-warm);
  font-weight: 550;
}

.dsrc-net-row-right.is-probing {
  color: var(--rc-muted);
  animation: dsrc-pulse 1.1s ease-in-out infinite;
}

.dsrc-net-chev {
  width: 14px;
  text-align: center;
  font-size: 17px;
  line-height: 1;
  color: color-mix(in srgb,var(--rc-muted) 75%,transparent);
  transition: transform .18s ease;
}

.dsrc-net-row[aria-expanded="true"] .dsrc-net-chev {
  transform: rotate(90deg);
}

.dsrc-best-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 7px;
  border-radius: 5px;
  background: color-mix(in srgb,var(--rc-teal) 14%,transparent);
  color: var(--rc-teal);
}

.dsrc-quick-switch {
  border: 1px solid var(--rc-line);
  background: var(--rc-paper);
  color: var(--rc-ink);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 11.5px;
  font-weight: 550;
  line-height: 20px;
  transition: border-color .14s,background .14s,color .14s;
}

.dsrc-quick-switch:hover {
  border-color: var(--rc-accent);
  color: var(--rc-accent);
  background: color-mix(in srgb,var(--rc-accent) 6%,var(--rc-paper));
}

@keyframes dsrc-dropdown-open {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.dsrc-net-panel>[data-net-row]:last-child>.dsrc-net-row-bar {
  border-radius: 0 0 16px 16px;
}

.dsrc-net-panel>[data-net-row]:last-child>.dsrc-net-row-bar.is-open {
  border-radius: 0;
}

.dsrc-net-panel>[data-net-row]:last-child>.dsrc-net-drawer {
  border-radius: 0 0 16px 16px;
}

.dsrc-net-drawer {
  position: relative;
  padding: 12px 18px 14px 36px;
  border-top: 1px solid color-mix(in srgb,var(--rc-hairline) 70%,transparent);
  background: color-mix(in srgb,var(--rc-ink) 2.4%,var(--rc-paper));
  display: flex;
  flex-direction: column;
  gap: 10px;
  animation: dsrc-dropdown-open .18s cubic-bezier(.22,1,.36,1);
}

.dsrc-net-drawer::before {
  content: '';
  position: absolute;
  left: 20px;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 2px;
  background: color-mix(in srgb,var(--rc-ink) 14%,transparent);
}

.dsrc-drawer-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  min-height: 30px;
}

.dsrc-drawer-line+.dsrc-drawer-line {
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb,var(--rc-hairline) 65%,transparent);
}

.dsrc-drawer-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--rc-muted);
  min-width: 0;
}

.dsrc-drawer-meta code {
  font: 11.5px/18px ui-monospace,Consolas,monospace;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--rc-fill);
  color: var(--rc-ink);
  overflow-wrap: anywhere;
}

.dsrc-port-chip {
  appearance: none;
  border: 1px dashed color-mix(in srgb,var(--rc-ink) 18%,transparent);
  background: var(--rc-fill);
  border-radius: 6px;
  padding: 1px 7px;
  display: inline-flex;
  align-items: center;
  transition: border-color .14s,background .14s;
}

.dsrc-port-chip:hover:not(:disabled) {
  border-color: var(--rc-accent);
  background: color-mix(in srgb,var(--rc-accent) 8%,var(--rc-paper));
}

.dsrc-port-chip code {
  background: transparent;
  padding: 0;
}

.dsrc-port-editor {
  min-width: 0;
  border: 0;
  margin: 0;
  padding: 0;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.dsrc-port-input {
  width: 72px;
  height: 26px;
  border: 1px solid var(--rc-accent);
  border-radius: 6px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  padding: 0 7px;
  font: 12px/24px ui-monospace,Consolas,monospace;
  font-variant-numeric: tabular-nums;
}

.dsrc-domain-ms {
  font-size: 11.5px;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
}

.dsrc-domain-ms.is-ok {
  color: var(--rc-teal);
}

.dsrc-domain-ms.is-fair {
  color: var(--rc-warm);
}

.dsrc-domain-ms.is-bad {
  color: var(--rc-danger);
}

.dsrc-drawer-input {
  margin-top: 0;
}

.dsrc-drawer-error {
  margin-top: 0;
}

.dsrc-drawer-trust {
  font-size: 11.5px;
  line-height: 1.5;
}

/* Progress steps */
.dsrc-steps-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--rc-muted);
}

.dsrc-step-pill {
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--rc-fill);
  font-size: 11.5px;
}

.dsrc-step-pill.active {
  background: var(--rc-indigo-soft);
  color: var(--rc-indigo);
  font-weight: 600;
  animation: dsrc-pulse 1.2s ease-in-out infinite;
}

.dsrc-step-pill.done {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
  font-weight: 600;
}

/* Slim self-hosted relay nodes */
.dsrc-slim-node-list {
  display: flex;
  flex-direction: column;
}

.dsrc-slim-node-wrap+.dsrc-slim-node-wrap {
  border-top: 1px solid color-mix(in srgb,var(--rc-hairline) 55%,transparent);
}

.dsrc-slim-node {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 7px 0;
}

.dsrc-slim-node-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.dsrc-slim-node-name {
  font-size: 13px;
  font-weight: 550;
  color: var(--rc-ink);
}

.dsrc-slim-node-url {
  font: 11.5px/18px ui-monospace,Consolas,monospace;
  color: var(--rc-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-slim-node-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  padding: 0 0 8px 16px;
  font-size: 11px;
  color: var(--rc-muted);
}

.dsrc-node-error-inline {
  color: var(--rc-danger);
}

.dsrc-dev-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: color-mix(in srgb,var(--rc-muted) 42%,transparent);
}

.dsrc-dev-dot.is-online {
  background: var(--rc-teal);
  box-shadow: 0 0 0 3px color-mix(in srgb,var(--rc-teal) 16%,transparent);
}

.dsrc-node-protocol[data-protocol=v2] {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
}

.dsrc-node-protocol[data-protocol=v1] {
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-node-identity {
  margin: 4px 0 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb,var(--rc-danger) 28%,var(--rc-line));
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-danger) 5%,var(--rc-paper));
  min-width: 0;
}

.dsrc-node-error {
  color: var(--rc-danger);
  font-size: 11.5px;
  font-weight: 550;
  overflow-wrap: anywhere;
}

.dsrc-node-fingerprints {
  margin-top: 4px;
  color: var(--rc-muted);
  font: 11px/18px ui-monospace,Consolas,monospace;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dsrc-node-identity .dsrc-button {
  margin-top: 8px;
}

/* Inputs & Mode Switch */
.dsrc-input {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 6px;
}

.dsrc-input input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 34px;
  border: 1px solid var(--rc-line);
  border-radius: 8px;
  background: var(--rc-paper);
  padding: 0 10px;
}

.dsrc-input input:focus {
  border-color: var(--rc-accent);
}

.dsrc-input input[aria-invalid=true] {
  border-color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 4%,var(--rc-paper));
}

.dsrc-input .dsrc-button {
  flex: none;
}

.dsrc-mode-switch {
  display: inline-flex;
  gap: 2px;
  margin: 0;
  padding: 3px;
  min-inline-size: 0;
  border: 0;
  border-radius: 9px;
  background: var(--rc-fill);
}

.dsrc-mode-switch button {
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  border-radius: 7px;
  padding: 5px 12px;
  font-size: 12px;
  min-height: 30px;
  white-space: nowrap;
  transition: background .16s,color .16s;
}

.dsrc-mode-switch button[aria-pressed=true] {
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(32,43,74,.12);
}
`
