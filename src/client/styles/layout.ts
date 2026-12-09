export const layout = `
.dsrc-card-head {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.dsrc-card-head h3 {
  flex: 0 1 auto;
  min-width: 0;
}

.dsrc-card-head .dsrc-tag,
.dsrc-card-head .dsrc-count {
  flex: none;
}

.dsrc-spacer {
  flex: 1;
  min-width: 0;
}

.dsrc-card-icon {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  flex: none;
  border-radius: 8px;
  background: color-mix(in srgb,var(--tone) 11%,transparent);
  color: var(--tone);
}

.dsrc-card-icon[data-tone=indigo] {
  --tone: var(--rc-indigo);
}

.dsrc-card-icon[data-tone=teal] {
  --tone: var(--rc-teal);
}

.dsrc-card-icon[data-tone=violet] {
  --tone: var(--rc-violet);
}

.dsrc-card-icon[data-tone=warm] {
  --tone: var(--rc-warm);
}

.dsrc-card-icon[data-tone=slate] {
  --tone: var(--rc-slate);
}

.dsrc-card-icon svg {
  width: 15px;
  height: 15px;
}

.dsrc-empty-icon {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--rc-fill);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
  opacity: .75;
}

.dsrc-empty-icon svg {
  width: 17px;
  height: 17px;
}

.dsrc-count {
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 6px;
  background: var(--rc-violet-soft);
  color: var(--rc-violet);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.dsrc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.dsrc-muted {
  color: var(--rc-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dsrc-note {
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 1.6;
  margin-top: 7px !important;
  overflow-wrap: anywhere;
}

/* Keep help beside the label without adding a row to the card. */
.dsrc-tip {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  vertical-align: middle;
}

.dsrc-tip .dsrc-tip-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--rc-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  line-height: 0;
  transition: color .14s,background-color .14s;
}

.dsrc-tip .dsrc-tip-btn>svg {
  display: block;
  width: 14px;
  height: 14px;
}

.dsrc-tip .dsrc-tip-btn:hover,
.dsrc-tip .dsrc-tip-btn:focus-visible,
.dsrc-tip.is-open .dsrc-tip-btn {
  color: var(--rc-ink);
  background: var(--rc-fill);
}

.dsrc-tip-bubble {
  position: absolute;
  left: -6px;
  bottom: calc(100% + 8px);
  z-index: 6;
  width: max-content;
  max-width: min(240px,60vw);
  padding: 7px 10px;
  border: 1px solid var(--rc-line);
  border-radius: 9px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  box-shadow: 0 10px 26px rgba(20,26,44,.18);
  font-size: 12px;
  font-weight: 400;
  line-height: 1.55;
  text-align: left;
  white-space: normal;
  overflow-wrap: anywhere;
  opacity: 0;
  visibility: hidden;
  transform: translateY(2px);
  transition: opacity .14s,transform .14s,visibility .14s;
  pointer-events: none;
}

.dsrc-tip-bubble:after {
  content: "";
  position: absolute;
  left: 12.5px;
  top: 100%;
  width: 7px;
  height: 7px;
  margin: -4px 0 0 -3.5px;
  background: var(--rc-paper);
  border-right: 1px solid var(--rc-line);
  border-bottom: 1px solid var(--rc-line);
  transform: rotate(45deg);
}

.dsrc-tip:hover .dsrc-tip-bubble,
.dsrc-tip:focus-within .dsrc-tip-bubble,
.dsrc-tip.is-open .dsrc-tip-bubble {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}

.dsrc-field-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsrc-field-head>label {
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
}

.dsrc-field-label {
  display: block;
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
}

.dsrc-empty {
  padding: 12px 0 0;
  color: var(--rc-muted);
}

.dsrc-error {
  color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 8%,transparent);
  border-radius: 8px;
  padding: 7px 10px;
  margin-top: 8px;
  overflow-wrap: anywhere;
}

.dsrc-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-row>.dsrc-actions {
  flex-shrink: 0;
}

.dsrc-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 5px 12px;
  border: 1px solid var(--rc-line);
  border-radius: 8px;
  background: transparent;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  transition: background .14s,border-color .14s,box-shadow .14s;
}

.dsrc-button:hover:not(:disabled) {
  background: var(--rc-fill);
  border-color: color-mix(in srgb,var(--rc-ink) 25%,var(--rc-line));
}

/* The phone entry is a link to the gateway, styled as the panel's own button. */
.dsrc a.dsrc-button {
  text-decoration: none;
  color: inherit;
}

.dsrc-primary {
  background: var(--rc-accent);
  border-color: var(--rc-accent);
  color: var(--rc-accent-ink) !important;
  font-weight: 650;
  box-shadow: 0 2px 5px color-mix(in srgb,var(--rc-accent) 20%,transparent);
}

.dsrc-primary:hover:not(:disabled) {
  background: var(--rc-accent);
  border-color: var(--rc-accent);
  filter: brightness(.94);
}

.dsrc-danger {
  border-color: transparent;
  color: var(--rc-danger) !important;
  padding-right: 8px;
  padding-left: 8px;
}

.dsrc-danger:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 9%,transparent);
  border-color: transparent;
}

.dsrc-ghost {
  border-color: transparent;
  color: var(--rc-muted) !important;
  padding-right: 8px;
  padding-left: 8px;
}

.dsrc-ghost:hover:not(:disabled) {
  border-color: transparent;
  color: var(--rc-ink) !important;
}

.dsrc .dsrc-stop {
  border-color: color-mix(in srgb,var(--rc-warm) 35%,var(--rc-line));
  color: var(--rc-warm);
  background: color-mix(in srgb,var(--rc-warm) 4%,transparent);
}

.dsrc-stop:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-warm) 9%,transparent);
  border-color: var(--rc-warm);
}

/* Quiet text-size actions: refresh, copy, rename */
.dsrc-mini-btn,
.dsrc-ghost-sm,
.dsrc-link-btn {
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12px;
  transition: background .14s,color .14s;
}

.dsrc-mini-btn {
  padding: 2px 6px;
  border-radius: 6px;
  white-space: nowrap;
}

.dsrc-mini-btn:hover:not(:disabled),
.dsrc-ghost-sm:hover:not(:disabled) {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-ghost-sm {
  padding: 4px 8px;
  border-radius: 7px;
  white-space: nowrap;
}

.dsrc-link-btn {
  color: var(--rc-accent);
  font-weight: 600;
  padding: 2px 4px;
}

.dsrc-link-btn:hover {
  text-decoration: underline;
}

.dsrc-tag {
  flex: none;
  font-size: 10px;
  font-weight: 500;
  line-height: 18px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-tag-teal,
.dsrc-tag[data-way=public] {
  background: var(--rc-teal-soft);
  color: var(--rc-teal);
}

.dsrc-tag[data-way=lan] {
  background: var(--rc-indigo-soft);
  color: var(--rc-indigo);
}

.dsrc-online {
  background: color-mix(in srgb,var(--rc-teal) 11%,transparent);
  color: var(--rc-teal);
}

.dsrc-pending {
  background: color-mix(in srgb,var(--rc-warm) 12%,transparent);
  color: var(--rc-warm);
}

.dsrc-tag[data-tone=ok] {
  background: color-mix(in srgb,var(--rc-success) 12%,transparent);
  color: var(--rc-success);
}

.dsrc-tag[data-tone=warn] {
  background: color-mix(in srgb,var(--rc-warm) 12%,transparent);
  color: var(--rc-warm);
}

.dsrc-tag[data-tone=danger] {
  background: color-mix(in srgb,var(--rc-danger) 12%,transparent);
  color: var(--rc-danger);
}

.dsrc-action-with-feedback {
  display: flex;
  align-items: center;
  min-width: 0;
}

.dsrc-action-feedback {
  color: var(--rc-teal);
  font-size: 11px;
  white-space: nowrap;
}

.dsrc-action-feedback:not(:empty) {
  margin-inline-start: 6px;
}

.dsrc-inline-notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px;
  margin-top: 12px;
  border: 1px solid color-mix(in srgb,var(--rc-indigo) 18%,var(--rc-line));
  border-radius: 9px;
  background: var(--rc-indigo-soft);
  font-size: 12px;
  line-height: 1.55;
}

.dsrc-inline-notice[data-tone=warn] {
  border-color: color-mix(in srgb,var(--rc-warm) 25%,var(--rc-line));
  background: var(--rc-warm-soft);
}

.dsrc-inline-notice[data-tone=danger] {
  border-color: color-mix(in srgb,var(--rc-danger) 25%,var(--rc-line));
  background: color-mix(in srgb,var(--rc-danger) 7%,var(--rc-paper));
}

.dsrc-notice-copy {
  min-width: 0;
  overflow-wrap: anywhere;
}

.dsrc-notice-action {
  flex: none;
  min-height: 28px;
  padding: 2px 8px;
  color: var(--rc-warm);
  border-color: color-mix(in srgb,var(--rc-warm) 28%,var(--rc-line));
  background: var(--rc-paper);
}

.dsrc-pane-message {
  font-size: 12px;
}

.dsrc-pane-message .dsrc-inline-notice {
  display: block;
}

.dsrc-panel-message {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
  padding: 9px 11px;
  border: 1px solid color-mix(in srgb,var(--rc-indigo) 18%,var(--rc-line));
  border-radius: 9px;
  background: var(--rc-indigo-soft);
  color: var(--rc-muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.dsrc-panel-message[data-tone=warn] {
  border-color: color-mix(in srgb,var(--rc-warm) 24%,var(--rc-line));
  background: var(--rc-warm-soft);
  color: var(--rc-warm);
}

.dsrc-panel-message[data-tone=danger] {
  border-color: color-mix(in srgb,var(--rc-danger) 24%,var(--rc-line));
  background: color-mix(in srgb,var(--rc-danger) 7%,var(--rc-paper));
  color: var(--rc-danger);
}

.dsrc-copy-fallback {
  width: 100%;
  min-height: 64px;
  resize: vertical;
  border: 1px solid var(--rc-line);
  border-radius: 7px;
  background: var(--rc-paper);
  padding: 8px;
  font: 12px/1.5 ui-monospace,Consolas,monospace;
  overflow-wrap: anywhere;
}

.dsrc-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  min-height: 200px;
}

.dsrc-loading .dsrc-note {
  margin-top: 3px !important;
}

.dsrc-loading-mark {
  width: 24px;
  height: 24px;
  flex: none;
  border: 2px solid var(--rc-indigo-soft);
  border-top-color: var(--rc-indigo);
  border-radius: 50%;
  animation: dsrc-spin .9s linear infinite;
}

/* the four connect blocks share one panel, split by hairlines instead of four borders */
.dsrc-panel {
  display: grid;
  grid-template-columns: minmax(0,1.48fr) minmax(0,1fr);
  align-items: stretch;
  margin-top: 12px;
  border: 1px solid var(--rc-line);
  border-radius: 16px;
  background: var(--rc-paper);
}

.dsrc-panel>* {
  min-width: 0;
}

.dsrc-panel>.dsrc-hero-card,
.dsrc-panel>.dsrc-bento-card,
.dsrc-panel>.dsrc-surface,
.dsrc-panel>.dsrc-device-stack {
  padding: 16px 18px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.dsrc-panel>.dsrc-device-stack>.dsrc-device-card {
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  padding: 0;
}

.dsrc-panel>*:nth-child(2n) {
  border-left: 1px solid var(--rc-hairline);
}

.dsrc-panel>*:nth-child(n+3) {
  border-top: 1px solid var(--rc-hairline);
}

/* native modal scroll containment and Apple-styled ConfirmDialog */
.dsrc-dialog:modal,
.dsrc-confirm-dialog:modal {
  overscroll-behavior: contain;
}

.dsrc-dialog::backdrop {
  overflow: hidden;
  overscroll-behavior: contain;
}

.dsrc-confirm-dialog {
  box-sizing: border-box;
  width: min(380px,calc(100vw - 32px));
  padding: 0;
  border: 1px solid var(--rc-line);
  border-radius: 16px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  box-shadow: 0 22px 60px rgba(0,0,0,.24);
  font: 13px/1.55 var(--dsh-font-family,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);
}

.dsrc-confirm-dialog::backdrop {
  background: rgba(0,0,0,.42);
  backdrop-filter: blur(4px);
  overflow: hidden;
  overscroll-behavior: contain;
}

.dsrc-confirm-body {
  padding: 20px 20px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsrc-confirm-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.4;
  color: var(--rc-ink);
}

.dsrc-confirm-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--rc-muted);
  overflow-wrap: anywhere;
}

.dsrc-confirm-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}

.dsrc-confirm-dialog .dsrc-button {
  cursor: pointer;
  color: var(--rc-ink);
  font: inherit;
}

.dsrc-confirm-dialog .dsrc-button:focus-visible {
  outline: 2px solid var(--rc-accent);
  outline-offset: 2px;
}

.dsrc-button-primary {
  background: var(--rc-accent);
  border-color: var(--rc-accent);
  color: var(--rc-accent-ink) !important;
  font-weight: 650;
}

.dsrc-button-primary:hover:not(:disabled) {
  background: var(--rc-accent);
  border-color: var(--rc-accent);
  filter: brightness(.94);
}

.dsrc-button-danger {
  background: var(--rc-danger);
  border-color: var(--rc-danger);
  color: #fff !important;
  font-weight: 650;
}

.dsrc-button-danger:hover:not(:disabled) {
  background: var(--rc-danger);
  border-color: var(--rc-danger);
  filter: brightness(.92);
}
`

export const publicGrid = `
/* public tab: the two domain/commands cards share one panel, same hairline language */
.dsrc-grid-2 {
  display: grid;
  grid-template-columns: repeat(2,minmax(0,1fr));
  align-items: stretch;
  border: 1px solid var(--rc-line);
  border-radius: 16px;
  background: var(--rc-paper);
}

.dsrc-grid-2>.dsrc-surface {
  padding: 16px 18px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.dsrc-grid-2>*+* {
  border-left: 1px solid var(--rc-hairline);
}
`
