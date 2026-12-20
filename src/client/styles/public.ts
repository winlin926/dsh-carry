export const publicToolbar = `
.dsrc-net-panel {
  margin-top: 0;
  border: 1px solid var(--rc-hairline);
  border-radius: 16px;
  background: var(--rc-paper);
  box-shadow: var(--rc-sheet-shadow);
  overflow: hidden;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.dsrc-net-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  min-height: 72px;
  padding: 15px 20px;
  border-radius: 0;
  border-bottom: 1px solid var(--rc-hairline);
  background: color-mix(in srgb,var(--rc-ink) 1.6%,var(--rc-paper));
}

.dsrc-net-hero-stats {
  display: flex;
  align-items: center;
  gap: 20px;
  flex-wrap: wrap;
  min-width: 0;
}

.dsrc-net-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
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

.dsrc-net-head-identity {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.dsrc-net-head-info {
  min-width: 0;
  flex: 1;
}

.dsrc-net-head-title {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  color: var(--rc-ink);
  font-size: 15.5px;
  font-weight: 620;
  line-height: 1.35;
}

.dsrc-net-head-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--rc-teal);
  flex: none;
}

.dsrc-net-head-dot.is-off {
  background: color-mix(in srgb,var(--rc-muted) 40%,transparent);
}

.dsrc-net-head-ms {
  color: var(--rc-muted);
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dsrc-net-head-sub {
  display: flex;
  align-items: center;
  min-width: 0;
  margin-top: 2px;
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 1.45;
}

.dsrc-net-head-sub > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-inline-url-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  border: 0;
  background: transparent;
  padding: 1px 6px 1px 0;
  border-radius: 5px;
  color: var(--rc-muted);
  font: 12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  overflow: hidden;
  white-space: nowrap;
  transition: color .14s ease,background .14s ease;
}

.dsrc-inline-url-btn > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-inline-url-btn svg {
  width: 12px;
  height: 12px;
  flex: none;
  opacity: .7;
}

.dsrc-inline-url-btn:hover {
  color: var(--rc-ink);
  background: var(--rc-fill);
}

.dsrc-net-hero > .dsrc-actions {
  flex: none;
  flex-wrap: nowrap;
  align-items: center;
  gap: 10px;
}

.dsrc-net-hero .dsrc-host-divider {
  width: 1px;
  height: 18px;
  background: var(--rc-hairline);
  flex: none;
}

@container (max-width:540px) {
  .dsrc-net-hero {
    padding: 14px 16px;
    row-gap: 12px;
  }

  .dsrc-net-hero > .dsrc-actions {
    flex-wrap: wrap;
  }
}
`
export const publicSettings = `
.pub-list-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.pub-row-wrap + .pub-row-wrap {
  border-top: 1px solid var(--rc-hairline);
}

.dsrc-net-row-bar {
  display: flex;
  align-items: center;
  background: transparent;
  transition: background .14s ease;
}

.dsrc-net-row-bar:hover {
  background: color-mix(in srgb,var(--rc-ink) 2.4%,transparent);
}

.dsrc-net-row-bar.is-open {
  background: color-mix(in srgb,var(--rc-ink) 2%,transparent);
}

.dsrc-net-row-bar>.dsrc-quick-switch {
  margin-right: 14px;
  flex: none;
}

.dsrc-net-row {
  flex: 1;
  min-width: 0;
  width: 100%;
  min-height: 67px;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 13px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  text-align: left;
  transition: background .14s ease;
}

.pub-row-wrap:last-child .dsrc-net-row {
  min-height: 63px;
  padding: 12px 20px;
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

.dsrc-net-row-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
  font-size: 12px;
  color: var(--rc-muted);
  font-variant-numeric: tabular-nums;
}

.dsrc-net-row-right.is-ok {
  color: var(--rc-teal);
  font-weight: 560;
}

.dsrc-net-row-right.is-fair {
  color: var(--rc-warm);
  font-weight: 560;
}

.dsrc-net-row-right.is-probing {
  color: var(--rc-muted);
  animation: dsrc-pulse 1.1s ease-in-out infinite;
}

.dsrc-net-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--rc-teal);
  flex: none;
}

.dsrc-net-chev {
  width: 16px;
  height: 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  font-size: 17px;
  line-height: 1;
  color: var(--rc-muted);
  opacity: .55;
  transition: transform .2s cubic-bezier(.22,1,.36,1);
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
  height: 26px;
  border: 1px solid var(--rc-line);
  background: var(--rc-paper);
  color: var(--rc-ink);
  border-radius: 7px;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 560;
  line-height: 24px;
  transition: border-color .14s,background .14s,color .14s;
}

.dsrc-quick-switch:hover {
  border-color: var(--rc-accent);
  color: var(--rc-accent-text);
  background: var(--rc-paper);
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

.pub-list-body .dsrc-net-drawer {
  position: relative;
  margin: 0;
  padding: 12px 18px 14px 36px;
  border: 0;
  border-top: 1px solid color-mix(in srgb,var(--rc-hairline) 70%,transparent);
  border-radius: 0;
  background: color-mix(in srgb,var(--rc-ink) 2.4%,var(--rc-paper));
  display: flex;
  flex-direction: column;
  gap: 10px;
  animation: dsrc-dropdown-open .18s cubic-bezier(.22,1,.36,1);
}

.pub-list-body .dsrc-net-drawer::before {
  content: '';
  position: absolute;
  left: 20px;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 2px;
  background: color-mix(in srgb,var(--rc-ink) 14%,transparent);
}

@container (max-width:540px) {
  .pub-list-body .dsrc-net-drawer {
    padding-inline: 28px 16px;
  }

  .pub-list-body .dsrc-net-drawer::before {
    left: 14px;
  }
}

@container (max-width:480px) {
  .pub-list-body .dsrc-net-drawer {
    padding: 12px 13px 12px 24px;
  }

  .pub-list-body .dsrc-net-drawer::before {
    left: 12px;
  }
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
  font: 12px/18px ui-monospace,Consolas,monospace;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  overflow-wrap: anywhere;
}

.dsrc-port-chip {
  appearance: none;
  border: 1px dashed color-mix(in srgb,var(--rc-ink) 18%,transparent);
  background: var(--rc-paper);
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
  font-size: 12px;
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
  font-size: 12px;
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
  font-size: 12px;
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
  font: 12px/18px ui-monospace,Consolas,monospace;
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
  font-size: 12px;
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
  font-size: 12px;
  font-weight: 550;
  overflow-wrap: anywhere;
}

.dsrc-node-fingerprints {
  margin-top: 4px;
  color: var(--rc-muted);
  font: 12px/18px ui-monospace,Consolas,monospace;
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

/* Primary confirmation buttons inside route drawers use a restrained ink fill. */
.dsrc-net-drawer .dsrc-ink-btn {
  background: #18181b;
  border: 1px solid #18181b;
  color: #ffffff !important;
  font-weight: 580;
}

.dsrc-net-drawer .dsrc-ink-btn:hover:not(:disabled) {
  background: #27272a;
  border-color: #27272a;
  color: #ffffff !important;
  filter: none;
}

@media (prefers-color-scheme: dark) {
  .dsrc-net-drawer .dsrc-ink-btn {
    background: #f4f4f5;
    border: 1px solid #f4f4f5;
    color: #18181b !important;
  }

  .dsrc-net-drawer .dsrc-ink-btn:hover:not(:disabled) {
    background: #e4e4e7;
    border-color: #e4e4e7;
    color: #18181b !important;
  }
}

 :is([data-theme="dark"],.dark,[data-ds-dark-theme]) .dsrc-net-drawer .dsrc-ink-btn {
  background: #f4f4f5;
  border: 1px solid #f4f4f5;
  color: #18181b !important;
}

 :is([data-theme="dark"],.dark,[data-ds-dark-theme]) .dsrc-net-drawer .dsrc-ink-btn:hover:not(:disabled) {
  background: #e4e4e7;
  border-color: #e4e4e7;
  color: #18181b !important;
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
