export const publicToolbar = `
/* public tab: access method, route preference, then the domain or relay view */
.dsrc-public-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 15px;
  border: 1px solid var(--rc-line);
  border-radius: 13px;
  background: var(--rc-paper);
}

.dsrc-toolbar-field {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  min-width: 0;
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
}

.dsrc-mode-switch button[aria-pressed=true] {
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(32,43,74,.12);
}

.dsrc-check {
  display: flex;
  align-items: center;
  gap: 9px;
  cursor: pointer;
}

.dsrc-check input {
  width: 16px;
  height: 16px;
  flex: none;
  margin: 0;
  accent-color: var(--rc-accent);
}
`

export const publicSettings = `
.dsrc-public-card {
  display: grid;
  gap: 10px;
  align-content: start;
}

.dsrc-public-relay {
  display: grid;
  gap: 12px;
}

.dsrc-nodes {
  display: block;
  min-width: 0;
  border: 1px solid var(--rc-line);
  border-radius: 13px;
  padding: 15px;
  background: var(--rc-paper);
}

.dsrc-nodes>.dsrc-card-head {
  margin-bottom: 2px;
}

.dsrc-service-state {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-top: 9px;
  min-width: 0;
  font-size: 12px;
  color: var(--rc-muted);
}

.dsrc-service-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--rc-slate);
}

.dsrc-service-state[data-tone=ok] .dsrc-service-dot {
  background: var(--rc-success);
}

.dsrc-service-state[data-tone=warn] .dsrc-service-dot {
  background: var(--rc-warning);
}

.dsrc-service-state[data-tone=danger] .dsrc-service-dot {
  background: var(--rc-danger);
}

.dsrc-service-state strong {
  font-weight: 650;
  color: var(--rc-ink);
}

.dsrc-service-state[data-tone=ok] strong {
  color: var(--rc-success);
}

.dsrc-service-state[data-tone=warn] strong {
  color: var(--rc-warning);
}

.dsrc-service-state[data-tone=danger] strong {
  color: var(--rc-danger);
}

.dsrc-service-reason {
  flex: 1 1 100%;
  min-width: 0;
  color: var(--rc-danger);
  overflow-wrap: anywhere;
}

.dsrc-service-origin {
  flex: 1 1 100%;
  min-width: 0;
  font: 11px/18px ui-monospace,Consolas,monospace;
  overflow-wrap: anywhere;
  word-break: break-all;
}

.dsrc-node-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
}

.dsrc-node {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 6px 12px;
  min-width: 0;
  padding: 10px 0;
  border-top: 1px solid var(--rc-line);
}

.dsrc-node-main {
  flex: 1 1 200px;
  min-width: 0;
}

.dsrc-node-title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 6px;
  min-width: 0;
}

.dsrc-node-name {
  font-weight: 600;
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dsrc-node-url {
  display: block;
  margin-top: 3px;
  color: var(--rc-muted);
  font: 11px/18px ui-monospace,Consolas,monospace;
  overflow-wrap: anywhere;
  word-break: break-all;
}

.dsrc-node-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  margin-top: 4px;
  font-size: 11px;
  color: var(--rc-muted);
  min-width: 0;
}

.dsrc-node-meta>span {
  min-width: 0;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dsrc-node-check {
  font-weight: 600;
}

.dsrc-node-check[data-tone=ok] {
  color: var(--rc-success);
}

.dsrc-node-check[data-tone=warn] {
  color: var(--rc-warning);
}

.dsrc-node-check[data-tone=danger] {
  color: var(--rc-danger);
}

.dsrc-node-fingerprint {
  font: 11px/18px ui-monospace,Consolas,monospace;
  letter-spacing: .02em;
}

.dsrc-node-kind[data-kind=gateway] {
  background: var(--rc-indigo-soft);
  color: var(--rc-indigo);
}

.dsrc-node-kind[data-kind=service] {
  background: var(--rc-violet-soft);
  color: var(--rc-violet);
}

.dsrc-node-kind[data-kind=unknown] {
  background: var(--rc-warm-soft);
  color: var(--rc-warm);
}

.dsrc-node-error {
  margin-top: 6px;
  color: var(--rc-danger);
  font-size: 11px;
  overflow-wrap: anywhere;
}

.dsrc-node>.dsrc-actions {
  margin-left: auto;
}

.dsrc-node-add {
  margin-top: 10px;
  padding-top: 11px;
  border-top: 1px solid var(--rc-line);
  min-width: 0;
}

.dsrc-node-add .dsrc-input {
  margin-top: 5px;
}

.dsrc-node-protocol[data-protocol=v2] {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
}

.dsrc-node-protocol[data-protocol=v1] {
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-node-protocol[data-protocol=unknown] {
  background: var(--rc-warm-soft);
  color: var(--rc-warm);
}

.dsrc-node-identity {
  margin-top: 8px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb,var(--rc-danger) 28%,var(--rc-line));
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-danger) 5%,var(--rc-paper));
  min-width: 0;
}

.dsrc-node-identity .dsrc-node-error {
  margin-top: 0;
}

.dsrc-node-identity .dsrc-node-fingerprints {
  margin-top: 4px;
  color: var(--rc-muted);
  font: 11px/18px ui-monospace,Consolas,monospace;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.dsrc-node-identity .dsrc-button {
  margin-top: 8px;
}

.dsrc-node-trust {
  color: var(--rc-muted);
}

.dsrc-cmd-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 8px;
}

.dsrc-cmd-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.dsrc-cmd-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-cmd-code {
  flex: 1;
  min-width: 0;
  padding: 5px 8px;
  border-radius: 7px;
  background: var(--rc-fill);
  color: var(--rc-ink);
  font: 11px/18px ui-monospace,Consolas,monospace;
  overflow-wrap: anywhere;
}

.dsrc-cmd-row .dsrc-button {
  flex: none;
  min-height: 28px;
  padding: 3px 9px;
  font-size: 12px;
}

.dsrc-field {
  min-width: 0;
  margin-top: 10px;
}

.dsrc-domain-field {
  margin-top: 0;
}

.dsrc-field>label {
  display: block;
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
}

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

.dsrc-input input[aria-invalid=true] {
  border-color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 4%,var(--rc-paper));
}

.dsrc-input .dsrc-button {
  flex: none;
}

.dsrc-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  flex-wrap: wrap;
  min-width: 0;
  margin-top: 10px;
}

.dsrc-status-note {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  color: var(--rc-muted);
  font-size: 12px;
}

.dsrc-status-label {
  flex: none;
  font-weight: 600;
}

.dsrc-status-value {
  min-width: 0;
  overflow-wrap: anywhere;
}

.dsrc-status-note[data-tone=ok] .dsrc-status-value {
  color: var(--rc-success);
}

.dsrc-status-note[data-tone=danger] .dsrc-status-value {
  color: var(--rc-danger);
}

.dsrc-status-note[data-tone=warn] .dsrc-status-value {
  color: var(--rc-warning);
}

.dsrc summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  min-height: 28px;
  cursor: pointer;
  list-style: none;
  font-weight: 600;
}

.dsrc summary::-webkit-details-marker {
  display: none;
}

.dsrc summary::after {
  content: '';
  flex: none;
  width: 7px;
  height: 7px;
  margin: 0 5px 4px 0;
  border-right: 1.5px solid var(--rc-muted);
  border-bottom: 1.5px solid var(--rc-muted);
  transform: rotate(45deg);
  transition: transform .15s;
}

.dsrc details[open]>summary::after {
  transform: rotate(225deg);
  margin-bottom: -5px;
  margin-top: 4px;
}

.dsrc-networks {
  margin-top: 10px;
}

.dsrc-networks summary {
  min-height: 26px;
  font-size: 12px;
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-networks .dsrc-summary-value {
  min-width: 0;
}

.dsrc-certificate {
  padding-top: 8px;
  border-top: 1px solid var(--rc-hairline);
}

.dsrc-certificate>.dsrc-setting-row {
  margin-top: 0;
}

.dsrc-cert-summary {
  flex-wrap: nowrap;
}

.dsrc-cert-summary>span:first-child {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-proxy-field {
  margin-top: 10px;
}

/* public tab bottom: collapsed advanced network settings */
.dsrc-preferences {
  padding: 0 15px;
}

.dsrc-preferences>summary {
  min-height: 52px;
}

.dsrc-settings-title {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: none;
}

.dsrc-summary-value {
  margin-left: auto;
  flex: 0 1 auto;
  min-width: min(100%,14em);
  color: var(--rc-muted);
  font-size: 11px;
  font-weight: 400;
  text-align: right;
  overflow-wrap: anywhere;
}

.dsrc-needs-attention {
  color: var(--rc-warm);
  font-weight: 600;
}

.dsrc-preferences-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 13px 0 14px;
  border-top: 1px solid var(--rc-line);
}

.dsrc-setting-group {
  min-width: 0;
}

.dsrc-setting-group+.dsrc-setting-group {
  padding-top: 14px;
  border-top: 1px solid var(--rc-line);
}

.dsrc-setting-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.dsrc-setting-kicker {
  font-size: 11px;
  color: var(--rc-muted);
}

/* public tab top: one-click public entry */
.dsrc-quick-card {
  margin-top: 12px;
  padding: 15px 18px;
  border-radius: 14px;
  border: 1px solid color-mix(in srgb,var(--rc-accent) 26%,var(--rc-line));
  background: linear-gradient(135deg,color-mix(in srgb,var(--rc-accent) 6%,var(--rc-paper)),var(--rc-paper) 62%,color-mix(in srgb,var(--rc-teal) 5%,var(--rc-paper)) 100%);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsrc-stack>.dsrc-quick-card {
  margin-top: 0;
}

.dsrc-quick-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.dsrc-quick-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.dsrc-quick-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.dsrc-quick-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsrc-quick-sub {
  font-size: 12px;
  color: var(--rc-muted);
  overflow-wrap: anywhere;
}

.dsrc-steps-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--rc-muted);
  padding-top: 4px;
}

.dsrc-step-pill {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--rc-fill);
  font-size: 11.5px;
}

.dsrc-step-pill.active {
  background: var(--rc-indigo-soft);
  color: var(--rc-indigo);
  font-weight: 600;
}

.dsrc-step-pill.done {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
  font-weight: 600;
}

/* Tab 2: graphical install choice cards & collapsible developer CLI commands */
.dsrc-install-cards {
  display: grid;
  grid-template-columns: repeat(2,minmax(0,1fr));
  gap: 10px;
  padding-top: 4px;
}

@container (max-width: 560px) {
  .dsrc-install-cards {
    grid-template-columns: minmax(0,1fr);
  }
}

.dsrc-install-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 13px 14px;
  border: 1px solid var(--rc-line);
  border-radius: 12px;
  background: var(--rc-paper);
  min-width: 0;
}

.dsrc-install-card-recommended {
  border-color: color-mix(in srgb,var(--rc-accent) 36%,var(--rc-line));
  background: linear-gradient(150deg,color-mix(in srgb,var(--rc-accent) 5%,var(--rc-paper)),var(--rc-paper) 75%);
}

.dsrc-install-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.dsrc-install-card-head strong {
  font-size: 13.5px;
  font-weight: 650;
  color: var(--rc-ink);
}

.dsrc-install-card-desc {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--rc-ink);
  line-height: 1.5;
}

.dsrc-install-card-actions {
  margin-top: auto;
  padding-top: 4px;
}

.dsrc-cli-disclosure {
  padding-top: 8px;
  border-top: 1px solid var(--rc-hairline);
}

.dsrc-cli-disclosure>summary {
  font-size: 12px;
  font-weight: 550;
  color: var(--rc-muted);
  min-height: 26px;
}

.dsrc-cli-disclosure>summary:hover {
  color: var(--rc-ink);
}

/* Tab 2: adaptive progressive disclosure for pro fixed domain & self-hosted relay */
.dsrc-pro-disclosure {
  padding: 0 15px;
}

.dsrc-pro-disclosure>summary {
  min-height: 52px;
}

.dsrc-pro-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 13px 0 15px;
  border-top: 1px solid var(--rc-line);
}

.dsrc-pro-domain-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dsrc-cmd-disclosure {
  padding: 0 15px;
}

.dsrc-cmd-disclosure>summary {
  min-height: 48px;
}

.dsrc-cmd-disclosure .dsrc-cmd-list {
  padding: 10px 0 14px;
  border-top: 1px solid var(--rc-line);
}
`
