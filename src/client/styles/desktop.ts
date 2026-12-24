export const desktop = `
.dsrc-desktop-head {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 10px;
  padding: 0 2px;
  margin-bottom: 14px;
}

.dsrc-head-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 30px;
  padding-right: 40px;
}

.dsrc-desktop-head h2 {
  font-size: 18px;
  line-height: 1.35;
  font-weight: 650;
  letter-spacing: -.02em;
}

.dsrc-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dsrc-tabs-right {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
  flex: none;
}

.dsrc-ver-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-fill);
  color: var(--rc-muted);
  font-size: 11px;
  font-weight: 530;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex: none;
  transition: background .15s ease,color .15s ease,border-color .15s ease;
}

button.dsrc-ver-pill {
  cursor: pointer;
}

button.dsrc-ver-pill:hover:not(:disabled) {
  background: color-mix(in srgb,var(--rc-ink) 7%,transparent);
  border-color: var(--rc-line);
  color: var(--rc-ink);
}

.dsrc-ver-pill.is-available {
  border-color: var(--rc-cta-border);
  background: var(--rc-cta-bg);
  color: var(--rc-cta-ink);
}

.dsrc-ver-pill.is-available:hover:not(:disabled) {
  border-color: var(--rc-cta-hover-border);
  background: var(--rc-cta-hover-bg);
  color: var(--rc-cta-hover-ink);
}

.dsrc-ver-pill.is-error {
  border-color: color-mix(in srgb,var(--rc-danger) 28%,transparent);
  background: color-mix(in srgb,var(--rc-danger) 9%,transparent);
  color: var(--rc-danger);
}

.dsrc-ver-pill svg {
  height: 11px;
  opacity: 0;
  margin-left: -2px;
  width: 0;
  transition: opacity .15s ease,width .15s ease,margin .15s ease;
}

.dsrc-ver-pill:hover svg,
.dsrc-ver-pill.is-checking svg {
  opacity: .85;
  width: 11px;
  margin-left: 0;
}

.dsrc-ver-pill.is-checking svg {
  animation: dsrc-spin .7s linear infinite;
}

.dsrc-gh-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: var(--rc-muted);
  opacity: .78;
  text-decoration: none;
  flex: none;
  transition: background .15s ease,color .15s ease,opacity .15s ease;
}

.dsrc-gh-icon-btn:hover {
  background: var(--rc-fill);
  color: var(--rc-ink);
  opacity: 1;
}

.dsrc-gh-icon-btn svg {
  width: 14.5px;
  height: 14.5px;
}

.dsrc-tabs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--rc-hairline);
}

.dsrc-tabs {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 20px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.dsrc-tab {
  position: relative;
  border: 0;
  background: transparent;
  border-radius: 0;
  padding: 4px 2px 9px;
  margin-bottom: -1px;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--rc-muted);
  transition: color .15s ease;
}

.dsrc-tab:hover { color: var(--rc-ink); }

.dsrc-tab[aria-selected=true] {
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-tab::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: var(--rc-accent);
  transform: scaleX(0);
  opacity: 0;
  transition: transform .18s cubic-bezier(.22,1,.36,1),opacity .15s ease;
}

.dsrc-tab[aria-selected=true]::after {
  transform: scaleX(1);
  opacity: 1;
}

.dsrc-global-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 560;
  letter-spacing: .01em;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-paper);
  color: var(--rc-muted);
  white-space: nowrap;
  user-select: none;
  flex: none;
}

.dsrc-global-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--rc-muted);
  flex: none;
}

.dsrc-global-status.is-live {
  background: color-mix(in srgb,var(--rc-teal) 9%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-teal) 24%,transparent);
  color: var(--rc-teal);
}

.dsrc-global-status.is-live .dsrc-global-status-dot {
  background: var(--rc-teal);
}

.dsrc-global-status.is-pending {
  background: color-mix(in srgb,var(--rc-accent) 11%,var(--rc-paper));
  border-color: color-mix(in srgb,var(--rc-accent) 28%,transparent);
  color: var(--rc-accent-text);
}

.dsrc-global-status.is-pending .dsrc-global-status-dot {
  background: var(--rc-accent);
}

.dsrc-dialog:has(> .dsrc-desktop) {
  padding: 0;
  overflow: hidden;
}

.dsrc-dialog > .dsrc-desktop {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: none;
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

.dsrc-dialog .dsrc-desktop-body > .dsrc-inline-notice,
.dsrc-dialog .dsrc-desktop-body > .dsrc-panel-message {
  margin-top: 0;
  margin-bottom: 12px;
}

.dsrc-refresh-qr[aria-busy=true] svg {
  animation: dsrc-spin 1s linear infinite;
}

/* Desktop controls share the compact reference type scale. */
.dsrc-desktop .dsrc-button {
  min-height: 32px;
  padding: 5px 12px;
  font-size: 12.5px;
  font-weight: 550;
  line-height: 20px;
}

/* Unified Cohesive Sheet */
.dsrc-unified-home {
  display: grid;
  grid-template-columns: 264px minmax(0,1fr);
  align-items: stretch;
  gap: 0;
  margin-top: 0;
  min-height: 0;
  background: var(--rc-paper);
  border: 1px solid var(--rc-hairline);
  border-radius: 16px;
  box-shadow: var(--rc-sheet-shadow);
  overflow: hidden;
}

.dsrc-host {
  display: flex;
  flex-direction: row;
  grid-column: 1 / -1;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  min-width: 0;
  min-height: 0;
  min-height: 72px;
  padding: 15px 20px;
  border: 0;
  border-bottom: 1px solid var(--rc-hairline);
  border-radius: 0;
  background: color-mix(in srgb,var(--rc-ink) 1.6%,var(--rc-paper));
  box-shadow: none;
}

.dsrc-host-identity,
.dsrc-host-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.dsrc-host-actions {
  gap: 10px;
  flex: none;
}

.dsrc-host-divider {
  width: 1px;
  height: 18px;
  background: var(--rc-hairline);
  flex: none;
}

.dsrc-host-awake {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 4px 2px;
  border-radius: 9px;
  transition: background .2s ease;
}

.dsrc-host-awake.is-active {
  background: transparent;
}

.dsrc-host-awake.is-armed {
  background: transparent;
}

.dsrc-host-awake-label {
  display: inline-flex;
  align-items: center;
  gap: 4.5px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--rc-muted);
  white-space: nowrap;
  transition: color .2s ease;
}

.dsrc-host-awake.is-active .dsrc-host-awake-label {
  color: var(--rc-ink);
}

.dsrc-host-awake.is-armed .dsrc-host-awake-label {
  color: var(--rc-warm);
  font-weight: 560;
}


.dsrc-host-awake .dsrc-switch-label {
  gap: 0;
  min-height: 0;
  margin-left: 0;
}

.dsrc-host-awake .dsrc-switch {
  display: inline-block;
  width: 32px;
  height: 18px;
  border-radius: 999px;
  background: color-mix(in srgb,var(--rc-ink) 16%,transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb,var(--rc-ink) 5%,transparent);
  transition: background .18s ease,box-shadow .18s ease;
}

.dsrc-host-awake:hover .dsrc-switch {
  background: color-mix(in srgb,var(--rc-ink) 22%,transparent);
}

.dsrc-host-awake .dsrc-switch-label input:checked+.dsrc-switch {
  background: var(--rc-teal);
  box-shadow: inset 0 0 0 1px color-mix(in srgb,#000 6%,transparent);
}

.dsrc-host-awake:hover .dsrc-switch-label input:checked+.dsrc-switch {
  background: color-mix(in srgb,var(--rc-teal) 90%,#000);
}

.dsrc-host-awake .dsrc-switch::after {
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(15,17,21,.25),0 0 0 .5px rgba(15,17,21,.06);
  transition: transform .2s cubic-bezier(.34,1.56,.64,1);
}

.dsrc-host-awake .dsrc-switch-label input:checked+.dsrc-switch::after {
  transform: translateX(14px);
}

.dsrc-host-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 11px;
  flex: none;
  color: var(--rc-ink);
  background: var(--rc-fill);
  border: 1px solid var(--rc-hairline);
  transition: background .2s ease,color .2s ease;
}

.dsrc-host[data-state="idle"] .dsrc-host-icon {
  color: var(--rc-muted);
  background: var(--rc-fill);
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
  font-weight: 620;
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

.dsrc-host-name svg { width: 14px; flex: none; color: var(--rc-muted); opacity: 0; transition: opacity .15s ease; }
.dsrc-host-name:hover svg,
.dsrc-host-name:focus-visible svg { opacity: 1; }
.dsrc-host-name:hover:not(:disabled) svg { color: var(--rc-accent-text); }

.dsrc-host-status {
  margin-top: 2px;
  color: var(--rc-muted);
  font-size: 12px;
  line-height: 18px;
}

.dsrc-host-status .dsrc-dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  background: var(--rc-teal);
  flex: none;
}

.dsrc-host-status .dsrc-dot.is-off {
  background: color-mix(in srgb,var(--rc-muted) 45%,transparent);
}

.dsrc-host-status:hover { color: var(--rc-ink); }

.dsrc-power {
  min-width: 86px;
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
  min-height: 0;
  height: 304px;
  max-height: 304px;
  padding: 0;
  border: 0;
  border-right: 1px solid var(--rc-hairline);
  border-radius: 0;
  display: flex;
  flex-direction: column;
  background: transparent;
  box-shadow: none;
  overflow: hidden;
}

.dsrc-unified-right {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 304px;
  max-height: 304px;
  padding: 0;
  gap: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  overflow: hidden;
}

/* Both desktop tabs share the same sheet height so switching tabs never resizes the dialog. */
@container (min-width:611px) {
  .dsrc-desktop .dsrc-unified-home {
    height: 416px;
    min-height: 416px;
    max-height: 416px;
    grid-template-rows: auto minmax(0,1fr);
  }

  .dsrc-desktop .dsrc-unified-home .dsrc-unified-left,
  .dsrc-desktop .dsrc-unified-home .dsrc-unified-right {
    height: auto;
    max-height: none;
  }

  .dsrc-desktop .dsrc-net-panel {
    min-height: 416px;
  }

  .dsrc-desktop .dsrc-net-panel .pub-row-wrap {
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
  }

  .dsrc-desktop .dsrc-net-panel .dsrc-net-row-bar {
    flex: 1;
  }

  .dsrc-desktop .dsrc-net-panel .dsrc-net-row {
    height: 100%;
  }
}

@container (max-width:610px) {
  .dsrc-unified-home { min-height: 0; }
  .dsrc-unified-home .dsrc-unified-left { height: auto; max-height: none; min-height: 0; overflow: visible; }
  .dsrc-unified-home .dsrc-unified-right { min-height: 0; max-height: none; height: auto; }
}

/* Android App download button and dialog */
.dsrc-android-app-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--rc-hairline);
  border-radius: 999px;
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-size: 12px;
  font-weight: 550;
  line-height: 1;
  white-space: nowrap;
  flex: none;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15,17,21,.04);
  transition: background .15s ease,color .15s ease,border-color .15s ease;
}

.dsrc-android-app-btn:hover {
  background: var(--rc-fill);
  border-color: var(--rc-line);
}

.dsrc-android-app-btn svg {
  width: 13px;
  height: 13px;
  flex: none;
  color: var(--rc-muted);
}

.dsrc-dialog.dsrc-android-dialog {
  position: relative;
  width: min(364px,calc(100vw - 32px));
  max-width: 364px;
  padding: 28px 24px 20px;
  border-radius: 22px;
  overflow: hidden;
  background: var(--rc-paper);
  box-shadow: 0 24px 64px rgba(15,17,25,.18);
}

.dsrc-dialog.dsrc-android-dialog::backdrop {
  background: rgba(15,17,25,.38);
  backdrop-filter: blur(6px);
}

.dsrc-android-dialog .dsrc-close {
  top: 14px;
  right: 14px;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  font-size: 18px;
  color: var(--rc-muted);
  transition: background .15s ease,color .15s ease;
}

.dsrc-android-dialog .dsrc-close:hover {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-android-dialog-body {
  max-height: calc(100dvh - 88px);
  overflow: auto;
  overscroll-behavior: contain;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.dsrc-android-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0;
  margin-bottom: 0;
}

.dsrc-android-app-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--rc-fill);
  border: 1px solid var(--rc-hairline);
  color: var(--rc-ink);
  display: grid;
  place-items: center;
  margin-bottom: 8px;
}

.dsrc-android-app-icon svg {
  width: 20px;
  height: 20px;
}

.dsrc-android-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -.02em;
  line-height: 1.3;
  color: var(--rc-ink);
}

.dsrc-android-head p {
  margin: 4px 0 0;
  color: var(--rc-muted);
  font-size: 13px;
  line-height: 1.45;
}

.dsrc-android-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  width: 100%;
  max-width: 268px;
  padding: 3px;
  gap: 3px;
  border-radius: 12px;
  background: var(--rc-fill);
  border: 1px solid var(--rc-hairline);
  margin-top: 16px;
  margin-bottom: 0;
  box-sizing: border-box;
}

@media (prefers-color-scheme: dark) {
  .dsrc-android-qr-stage {
    border-color: rgba(255,255,255,.08);
    box-shadow: 0 8px 24px rgba(0,0,0,.32);
  }
}

:is([data-theme="dark"],.dark,[data-ds-dark-theme]) .dsrc-android-qr-stage {
  border-color: rgba(255,255,255,.08);
  box-shadow: 0 8px 24px rgba(0,0,0,.32);
}

.dsrc-android-seg-btn {
  border: 0;
  background: transparent;
  height: 32px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 560;
  color: var(--rc-muted);
  cursor: pointer;
  border-radius: 9px;
  transition: background .16s ease,color .16s ease,box-shadow .16s ease,opacity .18s ease;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0;
}

.dsrc-android-seg-btn:hover {
  color: var(--rc-ink);
}

.dsrc-android-seg-btn.is-active {
  background: var(--rc-paper);
  color: var(--rc-ink);
  font-weight: 620;
  box-shadow: 0 1px 3px rgba(0,0,0,.08),0 0 0 1px var(--rc-hairline);
}

.dsrc-android-seg-btn:disabled {
  opacity: .42;
  cursor: not-allowed;
}

.dsrc-android-seg-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--rc-teal);
  flex: none;
}

.dsrc-android-qr-stage {
  position: relative;
  width: 196px;
  height: 196px;
  padding: 14px;
  box-sizing: border-box;
  border-radius: 20px;
  background: #ffffff;
  border: 1px solid var(--rc-hairline);
  box-shadow: 0 8px 26px rgba(15,17,25,.06);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  margin: 18px 0 14px;
  flex: none;
}

.dsrc-android-qr-stage img {
  width: 100%;
  height: 100%;
  display: block;
  image-rendering: pixelated;
  transition: filter .2s ease,opacity .2s ease;
}

.dsrc-android-qr-stage.is-dimmed img {
  filter: blur(4px);
  opacity: .25;
}

.dsrc-android-qr-skeleton {
  width: 100%;
  height: 100%;
  border-radius: 10px;
  background: linear-gradient(110deg,#eff0f2 30%,#f8f9fa 50%,#eff0f2 70%);
  background-size: 200% 100%;
  animation: dsrc-android-shimmer 1.3s ease-in-out infinite;
}

@keyframes dsrc-android-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}

.dsrc-android-qr-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: rgba(255,255,255,.72);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  padding: 16px;
  box-sizing: border-box;
}

.dsrc-android-qr-overlay .dsrc-loading-mark {
  width: 20px;
  height: 20px;
}

.dsrc-android-overlay-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(15,17,21,.12);
  background: #0f1115;
  color: #ffffff;
  font: inherit;
  font-size: 12.5px;
  font-weight: 560;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(15,17,21,.18);
  transition: transform .14s ease,opacity .14s ease;
}

.dsrc-android-overlay-btn:hover {
  transform: translateY(-1px);
  opacity: .92;
}

.dsrc-android-overlay-btn svg {
  width: 13px;
  height: 13px;
  flex: none;
}

.dsrc-android-overlay-hint {
  font-size: 12px;
  color: #4f5560;
  font-weight: 500;
  line-height: 1.4;
  max-width: 100%;
  overflow-wrap: anywhere;
}

.dsrc-android-caption {
  min-height: 22px;
  max-width: 100%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--rc-muted);
  margin-bottom: 16px;
  white-space: nowrap;
  overflow: hidden;
}

.dsrc-android-caption:last-child {
  margin-bottom: 0;
}

.dsrc-android-caption > span {
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsrc-android-caption.is-danger {
  color: var(--rc-danger);
}

.dsrc-android-caption-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--rc-teal);
  flex: none;
}

.dsrc-android-inline-refresh {
  border: 0;
  background: transparent;
  color: var(--rc-muted);
  width: 24px;
  height: 24px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  flex: none;
  transition: background .14s ease,color .14s ease;
}

.dsrc-android-inline-refresh:hover {
  background: var(--rc-fill);
  color: var(--rc-ink);
}

.dsrc-android-inline-refresh svg {
  width: 13px;
  height: 13px;
}

.dsrc-android-footer {
  width: 100%;
  padding-top: 14px;
  border-top: 1px solid var(--rc-hairline);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12px;
  color: var(--rc-muted);
  flex-wrap: wrap;
}

.dsrc-android-error-footer {
  margin-top: 16px;
}

.dsrc-android-footer a {
  color: var(--rc-muted);
  text-decoration: none;
  transition: color .15s ease;
}

.dsrc-android-footer a:hover {
  color: var(--rc-ink);
}

.dsrc-android-footer-sep {
  opacity: .4;
  user-select: none;
}

.dsrc-android-state-box {
  width: 100%;
  padding: 20px 12px 10px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.dsrc-android-state-icon {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--rc-fill);
  color: var(--rc-muted);
  display: grid;
  place-items: center;
}

.dsrc-android-state-icon.is-danger {
  background: color-mix(in srgb,var(--rc-danger) 10%,transparent);
  color: var(--rc-danger);
}

.dsrc-android-state-icon svg {
  width: 20px;
  height: 20px;
}

.dsrc-android-state-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--rc-ink);
}

.dsrc-android-state-desc {
  font-size: 12.5px;
  color: var(--rc-muted);
  max-width: 240px;
  line-height: 1.5;
}

.dsrc-android-pill-btn {
  margin-top: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 34px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid var(--rc-line);
  background: var(--rc-ink);
  color: var(--rc-paper);
  font: inherit;
  font-size: 12.5px;
  font-weight: 560;
  text-decoration: none;
  cursor: pointer;
  transition: opacity .15s ease;
}

.dsrc-android-pill-btn:hover {
  opacity: .88;
}

.dsrc-confirm-dialog.dsrc-usage-dialog {
  width: min(328px,calc(100vw - 32px));
  border-radius: 16px;
  border: 1px solid var(--rc-hairline);
  background: var(--rc-paper);
  box-shadow: 0 16px 40px rgba(15,17,21,.12),0 2px 6px rgba(15,17,21,.05);
  overflow: hidden;
  animation: dsrc-usage-pop .16s cubic-bezier(.22,1,.36,1);
}

.dsrc-confirm-dialog.dsrc-usage-dialog::backdrop {
  background: rgba(15,17,21,.16);
  backdrop-filter: blur(2px);
}

@media (prefers-color-scheme: dark) {
  .dsrc-confirm-dialog.dsrc-usage-dialog::backdrop {
    background: rgba(0,0,0,.34);
  }
}

:is([data-theme="dark"],.dark,[data-ds-dark-theme]) .dsrc-confirm-dialog.dsrc-usage-dialog::backdrop {
  background: rgba(0,0,0,.34);
}

@keyframes dsrc-usage-pop {
  from {
    opacity: 0;
    transform: translateY(5px) scale(.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.dsrc-usage-modal-body {
  padding: 22px 22px 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.dsrc-usage-title {
  margin: 0;
  font-size: 14px;
  font-weight: 550;
  line-height: 1.55;
  letter-spacing: -.005em;
  color: var(--rc-ink);
  text-wrap: balance;
}

.dsrc-usage-sub {
  margin: 6px 0 0;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.5;
  color: var(--rc-muted);
  opacity: .68;
}

.dsrc-usage-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  width: 100%;
  margin-top: 18px;
}

.dsrc-usage-btn {
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--rc-muted);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  opacity: .84;
  transition: background .14s ease,color .14s ease,filter .14s ease,opacity .14s ease,transform .1s ease;
}

.dsrc-usage-btn:hover:not(:disabled) {
  background: var(--rc-fill);
  color: var(--rc-ink);
  opacity: 1;
}

.dsrc-usage-btn:active:not(:disabled) {
  transform: scale(.98);
}

.dsrc-usage-btn:focus-visible {
  outline: 2px solid var(--rc-accent);
  outline-offset: 2px;
}

.dsrc-usage-btn.is-primary {
  border-color: transparent;
  background: var(--rc-action);
  color: var(--rc-accent-ink);
  font-weight: 580;
  opacity: 1;
  box-shadow: 0 2px 6px color-mix(in srgb,var(--rc-action) 20%,transparent);
}

.dsrc-usage-btn.is-primary:hover:not(:disabled) {
  background: var(--rc-action);
  color: var(--rc-accent-ink);
  filter: brightness(.93);
}

.dsrc-usage-btn:disabled {
  opacity: .45;
  cursor: default;
}
`
