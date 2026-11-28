export const CSS = `
.dsrc,
.dsrc-dialog {
  --rc-ink: #1a1c24;
  --rc-muted: #6b6d7a;
  --rc-line: #dcdde3;
  --rc-paper: #ffffff;
  --rc-fill: #f6f6f9;
  --rc-accent: #d97757;
  --rc-accent-ink: #ffffff;
  --rc-indigo: #4c5cc5;
  --rc-indigo-soft: color-mix(in oklab, var(--rc-indigo) 11%, transparent);
  --rc-teal: #157d75;
  --rc-teal-soft: color-mix(in oklab, var(--rc-teal) 11%, transparent);
  --rc-violet: #7050c8;
  --rc-violet-soft: color-mix(in oklab, var(--rc-violet) 11%, transparent);
  --rc-warm: #a75d19;
  --rc-warm-soft: color-mix(in oklab, var(--rc-warm) 12%, transparent);
  --rc-slate: #5d6b7a;
  --rc-slate-soft: color-mix(in oklab, var(--rc-slate) 12%, transparent);
  --rc-danger: #c23b3b;
  --rc-danger-soft: color-mix(in oklab, var(--rc-danger) 10%, transparent);
  --rc-success: #2f7d4f;
  --rc-success-soft: color-mix(in oklab, var(--rc-success) 11%, transparent);
  --rc-warning: #b06a12;
  --rc-warning-ink: #7c4306;
  --rc-warning-soft: color-mix(in oklab, var(--rc-warning) 12%, transparent);
  container-type: inline-size;
  max-width: 960px;
  margin: 0 auto;
  color: var(--rc-ink);
  font-size: 13px;
  line-height: 1.5;
}
.dsrc *,
.dsrc *::before,
.dsrc *::after { box-sizing: border-box; }
.dsrc, .dsrc button, .dsrc input, .dsrc select, .dsrc textarea { font-family: inherit; }
.dsrc :focus-visible { outline: 2px solid var(--rc-indigo); outline-offset: 2px; }
.dsrc h2, .dsrc h3 { margin: 0; font-weight: 600; letter-spacing: -0.01em; }
.dsrc h2 { font-size: 19px; }
.dsrc h3 { font-size: 13px; }
.dsrc :where(a) { color: var(--rc-indigo); }
.dsrc-visually-hidden {
  position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0;
  overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0;
}

/* header + tabs */
.dsrc-head {
  display: flex; align-items: center; gap: 10px;
  margin: 0 0 12px; padding-right: 30px;
}
.dsrc-head h2 { flex: 1 1 auto; min-width: 0; }
.dsrc-badge {
  display: inline-flex; align-items: center; gap: 6px; flex: 0 0 auto;
  min-height: 26px; padding: 0 10px; border: 1px solid var(--rc-line);
  border-radius: 999px; background: var(--rc-fill);
  color: var(--rc-muted); font-size: 12px; white-space: nowrap;
}
.dsrc-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: 0 0 auto; }
.dsrc-badge[data-state="ready"] { color: var(--rc-success); border-color: var(--rc-success); background: var(--rc-success-soft); }
.dsrc-badge[data-state="busy"] { color: var(--rc-warning); border-color: var(--rc-warning); background: var(--rc-warning-soft); }
.dsrc-badge[data-state="busy"] .dsrc-dot { animation: dsrc-pulse 1.2s ease-in-out infinite; }
.dsrc-badge[data-state="blocked"] { color: var(--rc-warning); border-color: var(--rc-warning); }
.dsrc-badge[data-state="error"] { color: var(--rc-danger); border-color: var(--rc-danger); background: var(--rc-danger-soft); }

.dsrc-tabs {
  display: flex; gap: 4px; margin: 0 0 14px;
  border-bottom: 1px solid var(--rc-line);
}
.dsrc-tabs button {
  appearance: none; display: inline-flex; align-items: center; gap: 8px;
  margin: 0 0 -1px; padding: 9px 12px; border: 0; border-bottom: 2px solid transparent;
  background: transparent; color: var(--rc-muted); font-size: 13px; font-weight: 500;
  min-height: 36px; cursor: pointer;
}
.dsrc-tabs button:hover { color: var(--rc-ink); }
.dsrc-tabs button[aria-selected="true"] { color: var(--rc-ink); border-bottom-color: var(--rc-accent); font-weight: 600; }
.dsrc-pill {
  display: inline-flex; align-items: center; min-height: 19px; padding: 0 7px;
  border-radius: 999px; font-size: 11px; font-weight: 500;
  color: var(--rc-muted); background: var(--rc-fill); border: 1px solid var(--rc-line);
}
.dsrc-pill[data-tone="ok"] { color: var(--rc-success); border-color: transparent; background: var(--rc-success-soft); }
.dsrc-pill[data-tone="warn"] {
  color: var(--rc-warning-ink);
  border-color: color-mix(in oklab, var(--rc-warning) 30%, transparent);
  background: color-mix(in oklab, var(--rc-warning) 18%, var(--rc-paper));
}
.dsrc-pill[data-tone="danger"] { color: var(--rc-danger); border-color: transparent; background: var(--rc-danger-soft); }
.dsrc-tab-panel { display: grid; gap: 14px; }
.dsrc-tab-panel-flush { gap: 0; }
.dsrc-advanced-slot { margin-top: 12px; }

/* surfaces */
.dsrc-surface {
  border: 1px solid var(--rc-line); border-radius: 13px;
  background: var(--rc-paper); padding: 15px;
}
.dsrc-card-head {
  display: flex; align-items: center; gap: 8px; min-width: 0;
  margin: 0 0 10px;
}
.dsrc-card-title { font-size: 13px; font-weight: 600; }
.dsrc-card-head h3 { flex: 0 0 auto; }
.dsrc-card-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 26px; height: 26px; border-radius: 8px; flex: 0 0 auto;
  color: var(--rc-indigo); background: var(--rc-indigo-soft);
}
.dsrc-card-icon[data-tone="teal"] { color: var(--rc-teal); background: var(--rc-teal-soft); }
.dsrc-card-icon[data-tone="violet"] { color: var(--rc-violet); background: var(--rc-violet-soft); }
.dsrc-card-icon[data-tone="warm"] { color: var(--rc-warm); background: var(--rc-warm-soft); }
.dsrc-card-icon[data-tone="slate"] { color: var(--rc-slate); background: var(--rc-slate-soft); }
.dsrc-count { color: var(--rc-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.dsrc-spacer { flex: 1 1 auto; }
.dsrc-tag {
  display: inline-flex; align-items: center; min-height: 20px; flex: 0 0 auto;
  padding: 0 7px; border: 1px solid var(--rc-line); border-radius: 999px;
  color: var(--rc-muted); background: var(--rc-fill);
  font-size: 11px; line-height: 1.4; white-space: nowrap;
}
.dsrc-tag[data-way="public"] { color: var(--rc-indigo); border-color: transparent; background: var(--rc-indigo-soft); }
.dsrc-tag[data-way="lan"] { color: var(--rc-teal); border-color: transparent; background: var(--rc-teal-soft); }
.dsrc-tag.dsrc-online { color: var(--rc-success); border-color: transparent; background: var(--rc-success-soft); }
.dsrc-tag.dsrc-pending { color: var(--rc-warning); border-color: transparent; background: var(--rc-warning-soft); }

/* buttons */
.dsrc button { font: inherit; color: inherit; }
.dsrc-button {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 34px; padding: 0 12px; border: 1px solid var(--rc-line); border-radius: 8px;
  background: var(--rc-paper); color: var(--rc-ink); font-size: 12.5px; font-weight: 500;
  white-space: nowrap; cursor: pointer;
}
.dsrc-button:hover:not(:disabled) { background: var(--rc-fill); }
.dsrc-button:disabled { cursor: default; opacity: 0.55; }
.dsrc-button.dsrc-primary { border-color: transparent; background: var(--rc-accent); color: var(--rc-accent-ink); }
.dsrc-button.dsrc-primary:hover:not(:disabled) { filter: brightness(1.04); }
.dsrc-button.dsrc-danger { color: var(--rc-danger); border-color: color-mix(in oklab, var(--rc-danger) 35%, var(--rc-line)); }
.dsrc-button.dsrc-danger:hover:not(:disabled) { background: var(--rc-danger-soft); }
.dsrc-button.dsrc-stop { color: var(--rc-danger); border-color: color-mix(in oklab, var(--rc-danger) 32%, var(--rc-line)); }
.dsrc-button.dsrc-ghost { border-color: transparent; background: transparent; color: var(--rc-muted); }
.dsrc-button.dsrc-ghost:hover:not(:disabled) { color: var(--rc-ink); background: var(--rc-fill); }
.dsrc-button.dsrc-sm { min-height: 28px; padding: 0 9px; font-size: 12px; border-radius: 7px; }
.dsrc-ghost {
  appearance: none; border: 0; background: transparent; padding: 4px 2px;
  color: var(--rc-muted); font-size: 12px; font-weight: 500; cursor: pointer;
  white-space: nowrap;
}
.dsrc-ghost:hover { color: var(--rc-ink); }
.dsrc-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.dsrc-link-btn {
  appearance: none; border: 0; background: transparent; margin-left: auto;
  padding: 4px 0; color: var(--rc-indigo); font-size: 12px; cursor: pointer;
}
.dsrc-link-btn:hover { text-decoration: underline; }

/* messages */
.dsrc-panel-message {
  margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--rc-line);
  border-radius: 10px; background: var(--rc-fill); color: var(--rc-muted);
}
.dsrc-panel-message[data-tone="info"] { color: var(--rc-ink); }
.dsrc-panel-message[data-tone="warn"] { border-color: var(--rc-warning); background: var(--rc-warning-soft); color: var(--rc-warning); }
.dsrc-panel-message[data-tone="danger"] { border-color: var(--rc-danger); background: var(--rc-danger-soft); color: var(--rc-danger); }
.dsrc-copy-fallback {
  display: block; width: 100%; margin-top: 8px; padding: 8px; resize: vertical;
  border: 1px solid var(--rc-line); border-radius: 8px; background: var(--rc-paper);
  color: var(--rc-ink); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px; line-height: 1.45;
}
.dsrc-inline-notice {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  margin: 0 0 10px; padding: 8px 10px; border-radius: 9px;
  border: 1px solid var(--rc-line); background: var(--rc-fill); color: var(--rc-muted); font-size: 12px;
}
.dsrc-inline-notice[data-tone="info"] { background: var(--rc-indigo-soft); border-color: transparent; color: var(--rc-indigo); }
.dsrc-inline-notice[data-tone="warn"] { background: var(--rc-warning-soft); border-color: transparent; color: var(--rc-warning); }
.dsrc-inline-notice[data-tone="danger"] { background: var(--rc-danger-soft); border-color: transparent; color: var(--rc-danger); }
.dsrc-notice-copy { flex: 1 1 160px; min-width: 0; }
.dsrc-button.dsrc-notice-action { min-height: 26px; padding: 0 9px; font-size: 11.5px; flex: 0 0 auto; }
.dsrc-action-with-feedback { display: inline-flex; align-items: center; gap: 8px; }
.dsrc-action-feedback {
  color: var(--rc-success); font-size: 12px; font-variant-numeric: tabular-nums;
  white-space: nowrap; animation: dsrc-pulse 0.3s ease-out;
}

/* connect tab: hero split */
.dsrc-hero-split {
  display: grid; grid-template-columns: minmax(0, 1.48fr) minmax(0, 1fr);
  gap: 14px; align-items: stretch;
}
.dsrc-hero-split > .dsrc-hero-card { height: 100%; }
.dsrc-hero-card {
  display: grid; gap: 12px; padding: 16px;
  border: 1px solid var(--rc-line); border-radius: 16px;
  background:
    linear-gradient(150deg,
      color-mix(in oklab, var(--rc-indigo) 5%, var(--rc-paper)) 0%,
      var(--rc-paper) 46%,
      color-mix(in oklab, var(--rc-teal) 4%, var(--rc-paper)) 100%);
}
.dsrc-hero-grid {
  display: grid; grid-template-columns: 154px minmax(0, 1fr);
  gap: 14px; align-items: start;
}
.dsrc-scan { display: grid; gap: 8px; justify-items: center; }
.dsrc-code {
  display: flex; align-items: center; justify-content: center;
  width: 154px; height: 154px; padding: 9px; border-radius: 12px;
  background: #ffffff; border: 1px solid var(--rc-line);
  box-shadow: 0 0 0 3px var(--rc-indigo-soft);
}
.dsrc-code[data-ready] { border-color: var(--rc-accent); }
.dsrc-code[data-expired] { opacity: 0.55; }
.dsrc-code img { width: 100%; height: 100%; display: block; }
.dsrc-placeholder { color: #6b6d7a; font-size: 11.5px; line-height: 1.45; text-align: center; padding: 0 6px; }
.dsrc-ghost.dsrc-code-refresh { justify-self: center; }
.dsrc-scan-entry { justify-self: center; text-align: center; font-size: 11.5px; }
.dsrc-brief { display: grid; gap: 10px; min-width: 0; align-content: start; }
.dsrc-hero-status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dsrc-hero-status strong { font-size: 17px; font-weight: 600; letter-spacing: -0.01em; }
.dsrc-connection-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.dsrc-url-bar {
  display: flex; align-items: center; gap: 8px; min-width: 0;
  padding: 6px 6px 6px 10px; border: 1px solid var(--rc-line); border-radius: 9px;
  background: color-mix(in oklab, var(--rc-paper) 70%, var(--rc-fill));
}
.dsrc-url-bar code {
  flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px;
}
.dsrc-hero-controls {
  display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding-top: 10px; border-top: 1px solid var(--rc-line);
}
.dsrc-hero-controls > .dsrc-networks { margin-left: auto; }
.dsrc-toggle { display: inline-flex; align-items: center; gap: 8px; color: var(--rc-muted); font-size: 12px; cursor: pointer; }
.dsrc-toggle input {
  appearance: none; width: 34px; height: 20px; margin: 0; border-radius: 999px;
  background: var(--rc-line); position: relative; transition: background 0.15s ease; cursor: pointer; flex: 0 0 auto;
}
.dsrc-toggle input::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
  border-radius: 50%; background: var(--rc-paper); transition: transform 0.15s ease;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
}
.dsrc-toggle input:checked { background: var(--rc-accent); }
.dsrc-toggle input:checked::after { transform: translateX(14px); }
.dsrc-networks > summary {
  list-style: none; cursor: pointer; color: var(--rc-muted); font-size: 12px; padding: 2px 0;
}
.dsrc-networks > summary::-webkit-details-marker { display: none; }
.dsrc-networks > summary::after { content: " ▾"; opacity: 0.7; }
.dsrc-nic-panel { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.dsrc-nic-chip {
  appearance: none; padding: 5px 9px; border: 1px solid var(--rc-line); border-radius: 8px;
  background: var(--rc-paper); color: var(--rc-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; cursor: pointer;
}
.dsrc-nic-chip:hover { background: var(--rc-fill); }

/* connect tab: devices */
.dsrc-device-stack { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.dsrc-device-stack > .dsrc-device-card { flex: 1 1 auto; }
.dsrc-requests { background: linear-gradient(160deg, var(--rc-paper), var(--rc-warm-soft)); }
.dsrc-row {
  display: flex; align-items: flex-start; gap: 10px; min-width: 0;
  padding: 9px 0; border-top: 1px solid var(--rc-line);
}
.dsrc-card-head + .dsrc-row, .dsrc-row:first-child { border-top: 0; }
.dsrc-device { min-width: 0; }
.dsrc-device-list .dsrc-device { padding: 9px 0; }
.dsrc-device-main { flex: 1 1 auto; min-width: 0; display: grid; gap: 3px; }
.dsrc-device-name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 500; }
.dsrc-device-meta, .dsrc-muted { color: var(--rc-muted); font-size: 11.5px; }
.dsrc-avatar {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border-radius: 50%; flex: 0 0 auto;
  background: var(--rc-indigo-soft); color: var(--rc-indigo); font-size: 11px; font-weight: 600;
}
.dsrc-avatar[data-tone="teal"] { background: var(--rc-teal-soft); color: var(--rc-teal); }
.dsrc-avatar[data-tone="violet"] { background: var(--rc-violet-soft); color: var(--rc-violet); }
.dsrc-avatar[data-tone="warm"] { background: var(--rc-warm-soft); color: var(--rc-warm); }
.dsrc-rename {
  width: 100%; min-height: 30px; padding: 0 8px;
  border: 1px solid var(--rc-indigo); border-radius: 7px;
  background: var(--rc-paper); color: var(--rc-ink); font-size: 12.5px;
}
.dsrc-empty-centered {
  display: grid; justify-items: center; gap: 6px; min-height: 112px;
  padding: 18px 8px; color: var(--rc-muted); text-align: center;
}
.dsrc-empty-centered svg { width: 34px; height: 34px; opacity: 0.45; }
.dsrc-empty { margin: 0; padding: 12px 0; color: var(--rc-muted); }
.dsrc-note { margin: 0; color: var(--rc-muted); font-size: 11.5px; line-height: 1.5; }
.dsrc-error { margin: 6px 0 0; color: var(--rc-danger); font-size: 12px; }

/* connect tab: bento */
.dsrc-bento-row {
  display: grid; grid-template-columns: minmax(0, 1.48fr) minmax(0, 1fr);
  gap: 14px; align-items: stretch;
}
.dsrc-bento-card { display: grid; gap: 10px; align-content: start; }
.dsrc-kv-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin: 0; }
.dsrc-kv-box { padding: 9px 10px; border: 1px solid var(--rc-line); border-radius: 10px; background: var(--rc-fill); min-width: 0; }
.dsrc-kv-box dt { color: var(--rc-muted); font-size: 11px; }
.dsrc-kv-box dd { margin: 2px 0 0; font-size: 12.5px; font-weight: 500; }
.dsrc-kv-box dd[data-tone="ok"] { color: var(--rc-success); }
.dsrc-kv-box dd[data-tone="warn"] { color: var(--rc-warning); }
.dsrc-host-card { display: grid; gap: 10px; align-content: start; }
.dsrc-host-rows { display: grid; gap: 8px; }
.dsrc-host-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dsrc-host-row code {
  flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: var(--rc-muted);
}
.dsrc-update-status { margin: 0; color: var(--rc-muted); font-size: 12px; }
.dsrc-update-status[data-tone="ok"] { color: var(--rc-success); }
.dsrc-update-status[data-tone="warn"] { color: var(--rc-warning); }
.dsrc-update-status[data-tone="danger"] { color: var(--rc-danger); }
.dsrc-field-label { color: var(--rc-muted); font-size: 11.5px; flex: 0 0 auto; }

/* public tab */
.dsrc-public-tab { display: grid; gap: 14px; }
.dsrc-public-toolbar {
  display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) auto;
  gap: 12px; align-items: end;
  padding: 12px 14px; border: 1px solid var(--rc-line); border-radius: 12px; background: var(--rc-fill);
}
.dsrc-toolbar-field { display: grid; gap: 5px; min-width: 0; }
.dsrc-mode {
  display: inline-flex; flex-wrap: wrap; gap: 2px; margin: 0; padding: 2px;
  width: fit-content; max-width: 100%;
  border: 1px solid var(--rc-line); border-radius: 9px; background: var(--rc-paper);
}
.dsrc-mode button {
  appearance: none; min-height: 28px; padding: 0 10px; border: 0; border-radius: 7px;
  background: transparent; color: var(--rc-muted); font-size: 12px; cursor: pointer; white-space: nowrap;
}
.dsrc-mode button[aria-pressed="true"] { background: var(--rc-ink); color: var(--rc-paper); }
.dsrc-check { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; color: var(--rc-muted); cursor: pointer; min-height: 28px; }
.dsrc-check input { accent-color: var(--rc-accent); width: 15px; height: 15px; margin: 0; }
.dsrc-grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 14px; align-items: start; }
.dsrc-public-card { display: grid; gap: 10px; align-content: start; }
.dsrc-relay-body { display: grid; gap: 8px; }
.dsrc-domain-field .dsrc-input { display: flex; gap: 8px; }
.dsrc-input {
  display: flex; gap: 8px; align-items: center; min-width: 0;
  padding: 5px 6px 5px 10px; border: 1px solid var(--rc-line); border-radius: 9px; background: var(--rc-paper);
}
.dsrc-input input {
  flex: 1 1 auto; min-width: 0; min-height: 30px; padding: 0; border: 0; outline: none;
  background: transparent; color: var(--rc-ink); font-size: 12.5px;
}
.dsrc-input input::placeholder { color: var(--rc-muted); }
.dsrc-input:focus-within { border-color: var(--rc-indigo); }
.dsrc-setting-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dsrc-setting-row .dsrc-status-note { flex: 1 1 200px; }
.dsrc-status-note { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; }
.dsrc-status-label { color: var(--rc-muted); }
.dsrc-status-value { color: var(--rc-ink); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsrc-status-note[data-tone="ok"] .dsrc-status-value { color: var(--rc-success); }
.dsrc-status-note[data-tone="warn"] .dsrc-status-value { color: var(--rc-warning); }
.dsrc-status-note[data-tone="danger"] .dsrc-status-value { color: var(--rc-danger); }
.dsrc-field { display: grid; gap: 6px; min-width: 0; }
.dsrc-certificate { border-top: 1px solid var(--rc-line); padding-top: 8px; }
.dsrc-certificate > summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px;
  min-height: 30px; font-size: 12px; color: var(--rc-ink);
}
.dsrc-certificate > summary::-webkit-details-marker { display: none; }
.dsrc-certificate > summary::after { content: "▾"; margin-left: auto; color: var(--rc-muted); }
.dsrc-certificate[open] > summary::after { content: "▴"; }
.dsrc-summary-value { margin-left: auto; color: var(--rc-muted); font-size: 11.5px; }
.dsrc-summary-value.dsrc-needs-attention { color: var(--rc-warning); }
.dsrc-fold-body { display: grid; gap: 8px; margin-top: 8px; }
.dsrc-certificate-inline { border-top: 1px solid var(--rc-line); padding-top: 8px; }
.dsrc-cmd-list { display: grid; gap: 8px; }
.dsrc-cmd-item { display: grid; gap: 4px; padding: 8px 0; border-top: 1px solid var(--rc-line); }
.dsrc-cmd-item:first-child { border-top: 0; padding-top: 0; }
.dsrc-cmd-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dsrc-cmd-code {
  flex: 1 1 auto; min-width: 0; padding: 6px 8px; border-radius: 7px; background: var(--rc-fill);
  color: var(--rc-ink); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px; line-height: 1.45; word-break: break-all; white-space: normal;
}
/* one-click public access: three quiet steps, not a progress bar */
.dsrc-quick-steps { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0; padding: 0; list-style: none; }
.dsrc-quick-steps li { display: inline-flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--rc-muted); }
.dsrc-quick-dot { flex: 0 0 auto; width: 7px; height: 7px; border-radius: 50%; background: var(--rc-line); }
.dsrc-quick-steps li[data-state="done"] { color: var(--rc-ink); }
.dsrc-quick-steps li[data-state="done"] .dsrc-quick-dot { background: var(--rc-success); }
.dsrc-quick-steps li[data-state="active"] { color: var(--rc-ink); }
.dsrc-quick-steps li[data-state="active"] .dsrc-quick-dot { background: var(--rc-accent); }
.dsrc-quick-steps li[data-state="failed"] { color: var(--rc-danger); }
.dsrc-quick-steps li[data-state="failed"] .dsrc-quick-dot { background: var(--rc-danger); }

/* public nodes */
.dsrc-nodes { display: grid; gap: 8px; min-width: 0; }
.dsrc-service-state {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  padding: 8px 10px; border: 1px solid var(--rc-line); border-radius: 9px; background: var(--rc-fill); font-size: 12px;
}
.dsrc-service-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--rc-muted); flex: 0 0 auto; }
.dsrc-service-state[data-tone="ok"] .dsrc-service-dot { background: var(--rc-success); }
.dsrc-service-state[data-tone="warn"] .dsrc-service-dot { background: var(--rc-warning); }
.dsrc-service-reason { color: var(--rc-danger); }
.dsrc-service-origin { color: var(--rc-muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.dsrc-node-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.dsrc-node { display: flex; flex-wrap: wrap; gap: 10px; min-width: 0; padding: 10px 0; border-top: 1px solid var(--rc-line); }
.dsrc-node-list .dsrc-node:first-child { border-top: 0; padding-top: 0; }
.dsrc-node-main { flex: 1 1 240px; min-width: 0; display: grid; gap: 4px; }
.dsrc-node-title { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 500; }
.dsrc-node-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsrc-node-url {
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--rc-muted); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px;
}
.dsrc-node-meta { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 11px; color: var(--rc-muted); }
.dsrc-node-check[data-tone="ok"] { color: var(--rc-success); }
.dsrc-node-check[data-tone="warn"] { color: var(--rc-warning); }
.dsrc-node-check[data-tone="danger"] { color: var(--rc-danger); }
.dsrc-node-fingerprint { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
.dsrc-node-error { flex-basis: 100%; margin: 0; color: var(--rc-danger); font-size: 11.5px; }
.dsrc-node-identity {
  flex-basis: 100%; display: grid; gap: 4px; padding: 8px 10px;
  border: 1px solid var(--rc-danger); border-radius: 8px; background: var(--rc-danger-soft);
}
.dsrc-node-fingerprints { margin: 0; color: var(--rc-muted); font-size: 11px; overflow-wrap: anywhere; }
.dsrc-node-actions { flex: 0 0 auto; }
.dsrc-node-add { display: grid; gap: 6px; padding-top: 8px; border-top: 1px solid var(--rc-line); }
.dsrc-node-add .dsrc-input { min-height: 36px; }
.dsrc-node-trust { color: var(--rc-muted); }

/* advanced fold */
.dsrc-preferences { padding: 0; }
.dsrc-preferences > summary {
  list-style: none; cursor: pointer; display: flex; align-items: center; gap: 8px;
  min-height: 44px; padding: 0 15px; border-radius: 13px;
}
.dsrc-preferences > summary::-webkit-details-marker { display: none; }
.dsrc-preferences > summary::after { content: "▾"; margin-left: 6px; color: var(--rc-muted); }
.dsrc-preferences[open] > summary::after { content: "▴"; }
.dsrc-settings-title { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 600; }
.dsrc-preferences-body { display: grid; gap: 14px; padding: 0 15px 15px; }
.dsrc-setting-group { display: grid; gap: 8px; }
.dsrc-setting-heading { display: flex; align-items: center; gap: 8px; }
.dsrc-setting-heading h4 { margin: 0; font-size: 12.5px; font-weight: 600; }
.dsrc-setting-kicker { margin-left: auto; color: var(--rc-muted); font-size: 11px; text-align: right; }
.dsrc-proxy-field { max-width: 420px; }
.dsrc-browser-entry { display: grid; gap: 6px; justify-items: start; }

/* loading */
.dsrc-loading { display: grid; gap: 10px; justify-items: start; padding: 18px; }
.dsrc-loading-mark {
  width: 18px; height: 18px; border-radius: 50%;
  border: 2px solid var(--rc-line); border-top-color: var(--rc-accent);
  animation: dsrc-spin 0.8s linear infinite;
}

/* sidebar entry + prompt dialog */
.dsrc-entry {
  appearance: none; display: inline-flex; align-items: center; gap: 7px;
  min-height: 36px; padding: 0 12px; border: 1px solid var(--rc-line); border-radius: 9px;
  background: var(--rc-paper); color: var(--rc-ink); font-size: 12.5px; cursor: pointer;
}
.dsrc-entry:hover { background: var(--rc-fill); }
.dsrc-entry-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--rc-warning); flex: 0 0 auto; }
.dsrc-entry-dot[data-state="ready"] { background: var(--rc-success); }
.dsrc-dialog {
  width: min(960px, calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  overflow: auto; border: 1px solid var(--rc-line); border-radius: 16px;
  background: var(--rc-paper); color: var(--rc-ink); padding: 20px 22px 22px;
  box-shadow: 0 18px 48px rgba(20, 24, 40, 0.22);
}
.dsrc-dialog::backdrop { background: rgba(32, 35, 52, 0.5); backdrop-filter: blur(3px); }
.dsrc-close {
  position: sticky; top: 0; float: right; z-index: 1;
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border: 1px solid var(--rc-line); border-radius: 8px;
  background: var(--rc-paper); color: var(--rc-muted); font-size: 18px; line-height: 1; cursor: pointer;
}
.dsrc-close:hover { color: var(--rc-ink); background: var(--rc-fill); }
.dsrc-dialog.dsrc-prompt { width: min(400px, calc(100vw - 32px)); }
.dsrc-prompt-device { margin: 0 0 6px; font-size: 15px; font-weight: 600; }

@keyframes dsrc-spin { to { transform: rotate(360deg); } }
@keyframes dsrc-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }

/* responsive */
@container (max-width: 760px) {
  .dsrc-hero-split, .dsrc-bento-row, .dsrc-grid-2, .dsrc-public-toolbar { grid-template-columns: minmax(0, 1fr); }
  .dsrc-public-toolbar { align-items: stretch; }
  .dsrc-kv-grid { grid-template-columns: minmax(0, 1fr); }
}
@container (max-width: 560px) {
  .dsrc-hero-grid { grid-template-columns: minmax(0, 1fr); }
  .dsrc-scan { justify-items: start; }
  .dsrc-ghost.dsrc-code-refresh, .dsrc-scan-entry { justify-self: start; }
  .dsrc-node-main { flex-basis: 100%; }
  .dsrc-node-actions { flex-basis: 100%; }
}
@media (max-width: 560px), (pointer: coarse) {
  .dsrc-button, .dsrc-ghost, .dsrc-rename, .dsrc-mode button, .dsrc-entry, .dsrc-dialog .dsrc-close { min-height: 44px; }
  .dsrc-button.dsrc-sm { min-height: 40px; }
  .dsrc-input input, .dsrc-pair-link input { font-size: 16px; }
  .dsrc-device-list .dsrc-device-meta { white-space: normal; }
}
@media (prefers-reduced-motion: reduce) {
  .dsrc *, .dsrc *::before, .dsrc *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
}
@media (prefers-color-scheme: dark) {
  .dsrc,
  .dsrc-dialog {
    --rc-ink: #eeedf4;
    --rc-muted: #adaeba;
    --rc-line: #414451;
    --rc-paper: #292b33;
    --rc-fill: #31333c;
    --rc-accent: #d97757;
    --rc-indigo: #a8b4ff;
    --rc-teal: #78cec0;
    --rc-violet: #b7a5f5;
    --rc-warm: #e4ae75;
    --rc-slate: #9aa7b4;
    --rc-danger: #ef9181;
    --rc-success: #83d2a6;
    --rc-warning: #e4ae75;
    --rc-warning-ink: #f0c48f;
  }
  .dsrc-code { border-color: #4a4e5c; }
  .dsrc-dialog { background: #24262d; }
  .dsrc-mode button[aria-pressed="true"] { background: var(--rc-ink); color: #24262d; }
}
`
