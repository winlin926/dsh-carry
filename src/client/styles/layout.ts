export const layout = `
.dsrc-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-card-head h3 {
  flex: 0 1 auto;
  min-width: 0;
}

.dsrc-card-head .dsrc-tag,
.dsrc-card-head .dsrc-count-quiet {
  flex: none;
}

.dsrc-count-quiet {
  font-size: 12px;
  font-weight: 500;
  color: var(--rc-muted);
  font-variant-numeric: tabular-nums;
}

.dsrc-spacer {
  flex: 1;
  min-width: 0;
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

.dsrc-inline-icon {
  width: 13.5px;
  height: 13.5px;
  flex: none;
  opacity: .85;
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

/* InfoTip primitive (retained for helper tooltips if used) */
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
}

.dsrc-tip .dsrc-tip-btn>svg {
  display: block;
  width: 14px;
  height: 14px;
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
  line-height: 1.55;
  opacity: 0;
  visibility: hidden;
  transform: translateY(2px);
  transition: opacity .14s,transform .14s,visibility .14s;
  pointer-events: none;
}

.dsrc-tip:hover .dsrc-tip-bubble,
.dsrc-tip:focus-within .dsrc-tip-bubble,
.dsrc-tip.is-open .dsrc-tip-bubble {
  opacity: 1;
  visibility: visible;
  transform: translateY(0);
}

.dsrc-field-label {
  display: block;
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
}

.dsrc-kv-label {
  font-size: 11px;
  color: var(--rc-muted);
}

.dsrc-error {
  color: var(--rc-danger);
  background: color-mix(in srgb,var(--rc-danger) 8%,transparent);
  border-radius: 8px;
  padding: 7px 10px;
  margin-top: 8px;
  font-size: 12px;
  overflow-wrap: anywhere;
}

/* Buttons */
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
  gap: 6px;
  min-height: 34px;
  padding: 5px 12px;
  border: 1px solid var(--rc-line);
  border-radius: 8px;
  background: transparent;
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  text-decoration: none;
  color: inherit;
  transition: background .14s,border-color .14s,transform .1s,box-shadow .14s;
}

.dsrc-button:hover:not(:disabled) {
  background: var(--rc-fill);
  border-color: color-mix(in srgb,var(--rc-ink) 25%,var(--rc-line));
}

.dsrc-button:active:not(:disabled) {
  transform: scale(.98);
}

.dsrc-primary {
  background: var(--rc-accent);
  border-color: var(--rc-accent);
  color: var(--rc-accent-ink) !important;
  font-weight: 650;
  box-shadow: 0 2px 6px color-mix(in srgb,var(--rc-accent) 26%,transparent);
}

.dsrc-primary:hover:not(:disabled) {
  background: var(--rc-accent);
  border-color: var(--rc-accent);
  filter: brightness(.93);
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
  border-color: transparent;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12.5px;
  padding: 4px 8px;
  min-height: 28px;
}

.dsrc .dsrc-stop:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 9%,transparent);
  border-color: transparent;
  color: var(--rc-danger);
}

.dsrc-mini-btn,
.dsrc-ghost-sm,
.dsrc-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12px;
  text-decoration: none;
  transition: background .14s,color .14s;
}

.dsrc-mini-btn {
  padding: 2px 6px;
  border-radius: 6px;
  white-space: nowrap;
}

.dsrc-ghost-sm {
  padding: 4px 8px;
  border-radius: 7px;
  white-space: nowrap;
}

.dsrc-mini-btn:hover:not(:disabled),
.dsrc-ghost-sm:hover:not(:disabled) {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-link-btn {
  color: var(--rc-accent);
  font-weight: 600;
  padding: 2px 4px;
}

.dsrc-link-btn:hover {
  text-decoration: underline;
}

/* Tags & Notices */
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
  display: inline-flex;
  align-items: center;
  min-width: 0;
}

.dsrc-action-feedback {
  color: var(--rc-teal);
  font-size: 11px;
  font-weight: 600;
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
  width: 100%;
  padding: 9px 11px;
  margin-top: 10px;
  border: 1px solid color-mix(in srgb,var(--rc-indigo) 18%,var(--rc-line));
  border-radius: 10px;
  background: var(--rc-indigo-soft);
  font-size: 12px;
  line-height: 1.5;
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

.dsrc-panel-message {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
  padding: 9px 12px;
  border: 1px solid color-mix(in srgb,var(--rc-indigo) 18%,var(--rc-line));
  border-radius: 10px;
  background: var(--rc-indigo-soft);
  color: var(--rc-ink);
  font-size: 12px;
  overflow-wrap: anywhere;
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
  min-height: 220px;
  padding: 24px;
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

/* Native modal scroll containment & Apple ConfirmDialog */
.dsrc-dialog:modal,
.dsrc-confirm-dialog:modal {
  overscroll-behavior: contain;
}

.dsrc-dialog::backdrop,
.dsrc-confirm-dialog::backdrop {
  overflow: hidden;
  overscroll-behavior: contain;
}

.dsrc-confirm-dialog {
  box-sizing: border-box;
  width: min(390px,calc(100vw - 32px));
  padding: 0;
  border: 1px solid var(--rc-line);
  border-radius: 16px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  box-shadow: 0 22px 60px rgba(0,0,0,.26);
  font: 13px/1.55 var(--dsh-font-family,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);
}

.dsrc-confirm-dialog::backdrop {
  background: rgba(20,24,38,.44);
  backdrop-filter: blur(4px);
}

.dsrc-confirm-body {
  padding: 20px 20px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsrc-confirm-title {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.4;
  color: var(--rc-ink);
}

.dsrc-confirm-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.55;
  color: var(--rc-muted);
  white-space: pre-line;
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

.dsrc-button-danger {
  background: var(--rc-danger);
  border-color: var(--rc-danger);
  color: #ffffff !important;
  font-weight: 650;
}

.dsrc-button-danger:hover:not(:disabled) {
  background: var(--rc-danger);
  border-color: var(--rc-danger);
  filter: brightness(.92);
}
`

export const publicGrid = ``
