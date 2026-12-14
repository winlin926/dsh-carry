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
  padding: 0 var(--rc-inset) var(--rc-inset);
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

.dsrc-version {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  gap: 4px;
  height: 22px;
  min-height: 22px;
  border: 1px solid color-mix(in srgb,var(--rc-line) 90%,transparent);
  padding: 0 8px;
  border-radius: 999px;
  color: var(--rc-muted);
  background: color-mix(in srgb,var(--rc-paper) 70%,transparent);
  font-size: 11px;
  font-weight: 550;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  flex: none;
  min-width: 0;
  transition: background .15s,color .15s,border-color .15s;
}

.dsrc-version span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-version svg {
  width: 11px;
  height: 11px;
  flex: none;
  opacity: .75;
}

.dsrc-version-short { display: none; }

.dsrc-version[data-phase=available] {
  color: var(--rc-accent-text);
  font-weight: 600;
  border-color: color-mix(in srgb,var(--rc-accent) 35%,transparent);
  background: color-mix(in srgb,var(--rc-accent) 10%,var(--rc-paper));
}

.dsrc-version[data-phase=checking] svg,
.dsrc-version[data-phase=updating] svg,
.dsrc-refresh-qr[aria-busy=true] svg,
.dsrc-qr-sublink[aria-busy=true] svg {
  animation: dsrc-spin 1s linear infinite;
}

.dsrc-version:hover:not(:disabled) {
  background: var(--rc-paper);
  color: var(--rc-ink);
  border-color: color-mix(in srgb,var(--rc-ink) 20%,var(--rc-line));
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
