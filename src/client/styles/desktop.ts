export const desktop = `
.dsrc-desktop-head {
  display: grid;
  grid-template-columns: minmax(0,1fr) auto minmax(0,1fr);
  align-items: center;
  gap: 12px;
  min-height: 36px;
}

.dsrc-desktop-head h2 {
  font-size: 18px;
  line-height: 1.35;
  letter-spacing: -.02em;
}

.dsrc-title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-dialog:has(> .dsrc-desktop) {
  padding: 0;
  overflow: hidden;
}

.dsrc-dialog > .dsrc-desktop {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-height: inherit;
  padding-inline: var(--rc-inset);
}

.dsrc-dialog .dsrc-desktop-head {
  margin-top: var(--rc-top);
  flex: none;
}

.dsrc-dialog .dsrc-desktop-body {
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  margin-inline: calc(-1 * var(--rc-inset));
  padding: 0 var(--rc-inset) 18px;
  scrollbar-width: thin;
}

.dsrc-tabs {
  display: flex;
  padding: 3px;
  gap: 2px;
  border-radius: 10px;
  background: color-mix(in srgb,var(--rc-ink) 6%,transparent);
}

.dsrc-tab {
  border-radius: 7px;
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  padding: 5px 15px;
  min-height: 30px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  transition: background .15s,color .15s;
}

.dsrc-tab:hover { color: var(--rc-ink); }

.dsrc-tab[aria-selected=true] {
  font-weight: 600;
  color: var(--rc-ink);
  background: var(--rc-paper);
  box-shadow: 0 1px 4px #00000015,0 0 0 1px #00000004;
}

.dsrc-ver-bare {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  height: 24px;
  padding: 0 7px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--rc-muted);
  font-size: 12px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  transition: background .15s,color .15s;
}

.dsrc-ver-bare::before {
  content: '';
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--rc-accent);
}

.dsrc-ver-bare[data-phase=available] {
  color: var(--rc-accent-text);
  background: color-mix(in srgb,var(--rc-accent) 10%,transparent);
}

.dsrc-ver-bare:hover:not(:disabled) {
  color: var(--rc-ink);
}

.dsrc-ver-bare[data-phase=available]:hover:not(:disabled) {
  color: var(--rc-accent-text);
  background: color-mix(in srgb,var(--rc-accent) 16%,transparent);
}

.dsrc-meta-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  margin-top: 14px;
  padding: 2px 2px 0;
  font-size: 12px;
  color: var(--rc-muted);
}

.dsrc-meta-ver,
.dsrc-meta-links a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 0;
  background: transparent;
  color: inherit;
  opacity: .72;
  font-size: inherit;
  font-weight: inherit;
  line-height: 1.5;
  text-decoration: none;
  white-space: nowrap;
  transition: color .15s,opacity .15s;
}

.dsrc-meta-ver {
  padding: 2px 0;
}

.dsrc-meta-ver[data-phase=available] {
  color: var(--rc-accent-text);
}

.dsrc-meta-ver[data-phase=available]::before {
  content: '';
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--rc-accent);
}

.dsrc-meta-ver:hover:not(:disabled),
.dsrc-meta-links a:hover {
  color: var(--rc-ink);
  opacity: 1;
}

.dsrc-meta-ver svg,
.dsrc-meta-links a svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.dsrc-meta-ver[data-phase=checking] svg,
.dsrc-meta-ver[data-phase=updating] svg,
.dsrc-refresh-qr[aria-busy=true] svg,
.dsrc-qr-sublink[aria-busy=true] svg {
  animation: dsrc-spin 1s linear infinite;
}

.dsrc-meta-links {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}

.dsrc-unified-home {
  display: grid;
  grid-template-columns: 256px minmax(0,1fr);
  gap: 12px;
  margin-top: 18px;
  background: transparent;
  box-shadow: none;
}

.dsrc-host {
  display: flex;
  grid-column: 1 / -1;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
  padding: 16px 20px;
  border: 0;
  border-radius: 15px;
  background: var(--rc-paper);
  box-shadow: 0 0 0 1px var(--rc-dialog-border),var(--rc-sheet-shadow);
}

.dsrc-host-identity,
.dsrc-host-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.dsrc-host-actions {
  gap: 20px;
  flex: none;
}

.dsrc-host-actions .dsrc-switch-label {
  min-height: 34px;
  font-size: 13px;
  color: var(--rc-muted);
}

.dsrc-host-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  flex: none;
  color: var(--rc-muted);
  background: var(--rc-fill);
  transition: background .2s ease,color .2s ease;
}

.dsrc-host[data-state=ready] .dsrc-host-icon {
  color: var(--rc-teal);
  background: color-mix(in srgb,var(--rc-teal) 11%,var(--rc-paper));
}

.dsrc-host-icon svg { width: 22px; }
.dsrc-host-info { min-width: 0; }

.dsrc-host-name,
.dsrc-host-status {
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 0;
  border: 0;
  background: transparent;
  border-radius: 4px;
  text-align: start;
}

.dsrc-host-name,
.dsrc-host-input {
  color: var(--rc-ink);
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}

.dsrc-name-edit {
  display: flex;
  max-width: 100%;
  align-items: center;
  gap: 5px;
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 0;
}

.dsrc-host-info .dsrc-name-edit { margin: -5px 0 1px; }
.dsrc-device-info .dsrc-rename { min-width: 0; }
.dsrc-host-input {
  width: 220px;
  min-width: 0;
  height: 30px;
  padding: 0 7px;
  border: 1px solid var(--rc-line);
  border-radius: 7px;
  background: var(--rc-paper);
}

.dsrc-name-edit button {
  display: grid;
  place-items: center;
  flex: none;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: var(--rc-fill);
  color: var(--rc-muted);
}

.dsrc-name-edit button:first-of-type {
  background: color-mix(in srgb,var(--rc-accent) 12%,var(--rc-paper));
  color: var(--rc-accent-text);
}

.dsrc-name-edit button:hover:not(:disabled) { box-shadow: inset 0 0 0 1px currentColor; }
.dsrc-name-edit svg { width: 16px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }

.dsrc-host-name span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsrc-host-name svg { width: 14px; flex: none; color: var(--rc-muted); }
.dsrc-host-name:hover:not(:disabled) svg { color: var(--rc-accent-text); }

.dsrc-host-status {
  margin-top: 3px;
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 18px;
}

.dsrc-host-status:hover { color: var(--rc-ink); }
.dsrc-host-status .dsrc-dot { width: 7px; height: 7px; margin-inline-start: 1px; }
.dsrc-host[data-state=ready] .dsrc-dot { color: var(--rc-teal); }
.dsrc-host[data-state=busy] .dsrc-dot,
.dsrc-host[data-state=blocked] .dsrc-dot { color: var(--rc-warm); }
.dsrc-host[data-state=error] .dsrc-dot { color: var(--rc-danger); }

.dsrc-power {
  min-width: 104px;
  font-weight: 550;
  color: var(--rc-ink);
}

.dsrc-power svg { width: 15px; }
.dsrc-power:not(.dsrc-primary):hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-danger) 6%,transparent);
  border-color: color-mix(in srgb,var(--rc-danger) 40%,var(--rc-line));
  color: var(--rc-danger);
}

.dsrc-unified-left {
  min-width: 0;
  padding: 24px 20px 22px;
  border: 0;
  border-radius: 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--rc-paper);
  box-shadow: 0 0 0 1px var(--rc-dialog-border),var(--rc-sheet-shadow);
}

.dsrc-unified-right {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 20px 22px;
  gap: 18px;
  border: 0;
  border-radius: 15px;
  background: var(--rc-paper);
  box-shadow: 0 0 0 1px var(--rc-dialog-border),var(--rc-sheet-shadow);
}
`
