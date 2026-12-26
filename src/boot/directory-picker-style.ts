const lightVars = `
  --dp-bg: var(--dsw-alias-bg-layer-2, #ffffff);
  --dp-surface: var(--dsw-alias-bg-module-platform, #f4f5f7);
  --dp-surface-hover: color-mix(in srgb, var(--dp-ink) 8%, var(--dp-surface));
  --dp-row-hover: color-mix(in srgb, var(--dp-ink) 4.5%, transparent);
  --dp-row-active: color-mix(in srgb, var(--dp-ink) 9%, transparent);
  --dp-ink: var(--dsw-alias-label-primary, #0f1115);
  --dp-muted: var(--dsw-alias-label-secondary, #61666b);
  --dp-subtle: color-mix(in srgb, var(--dp-muted) 72%, transparent);
  --dp-line: var(--dsw-alias-border-l2, rgba(15, 17, 21, 0.085));
  --dp-line-strong: color-mix(in srgb, var(--dp-ink) 15%, transparent);
  --dp-scrim: rgba(15, 17, 21, 0.36);
  --dp-primary-bg: #111318;
  --dp-primary-hover: #252830;
  --dp-primary-ink: #ffffff;
  --dp-accent: #c45836;
  --dp-accent-soft: rgba(196, 88, 54, 0.1);
  --dp-accent-border: rgba(196, 88, 54, 0.28);
  --dp-accent-ink: #b34928;
  --dp-folder-bg: color-mix(in srgb, var(--dp-ink) 5%, var(--dp-bg));
  --dp-folder-ink: color-mix(in srgb, var(--dp-ink) 70%, transparent);
  --dp-danger: var(--dsw-alias-state-error-primary, #b83b30);
  --dp-danger-soft: color-mix(in srgb, var(--dp-danger) 10%, transparent);
  --dp-sheet-shadow: 0 -10px 40px rgba(15, 17, 21, 0.14), 0 0 0 1px rgba(15, 17, 21, 0.06);
  --dp-modal-shadow: 0 24px 64px rgba(15, 17, 21, 0.2), 0 2px 8px rgba(15, 17, 21, 0.06), 0 0 0 1px rgba(15, 17, 21, 0.08);
`

const darkVars = `
  --dp-bg: var(--dsw-alias-bg-layer-2, #202124);
  --dp-surface: var(--dsw-alias-bg-module-platform, #2b2d31);
  --dp-surface-hover: color-mix(in srgb, var(--dp-ink) 9%, var(--dp-surface));
  --dp-row-hover: rgba(255, 255, 255, 0.055);
  --dp-row-active: rgba(255, 255, 255, 0.11);
  --dp-ink: var(--dsw-alias-label-primary, #f4f5f7);
  --dp-muted: var(--dsw-alias-label-secondary, #9da3ac);
  --dp-subtle: color-mix(in srgb, var(--dp-muted) 68%, transparent);
  --dp-line: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.09));
  --dp-line-strong: rgba(255, 255, 255, 0.16);
  --dp-scrim: rgba(0, 0, 0, 0.56);
  --dp-primary-bg: #f4f5f7;
  --dp-primary-hover: #dfe2e8;
  --dp-primary-ink: #111318;
  --dp-accent: #d97757;
  --dp-accent-soft: rgba(217, 119, 87, 0.16);
  --dp-accent-border: rgba(217, 119, 87, 0.38);
  --dp-accent-ink: #f3a385;
  --dp-folder-bg: rgba(255, 255, 255, 0.06);
  --dp-folder-ink: rgba(244, 245, 247, 0.78);
  --dp-danger: var(--dsw-alias-state-error-primary, #ef9181);
  --dp-danger-soft: rgba(239, 145, 129, 0.14);
  --dp-sheet-shadow: 0 -12px 48px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.1);
  --dp-modal-shadow: 0 28px 72px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.11);
`

export const DIRECTORY_PICKER_CSS = `
#dsh-rc-dir-picker {
  color-scheme: light dark;
  ${lightVars}
  box-sizing: border-box;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dp-ink);
  font-family: var(--dsh-font-family, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif);
  font-size: 14px;
  line-height: 1.45;
  width: min(500px, calc(100vw - 32px));
  max-width: 100vw;
  height: min(560px, calc(100dvh - 48px));
  max-height: calc(100dvh - 32px);
  margin: auto;
  overflow: visible;
}

@media (prefers-color-scheme: dark) {
  #dsh-rc-dir-picker {
    color-scheme: dark;
    ${darkVars}
  }
}

:is([data-theme="dark"], .dark, [data-ds-dark-theme]) #dsh-rc-dir-picker {
  color-scheme: dark;
  ${darkVars}
}

[data-theme="light"] #dsh-rc-dir-picker {
  color-scheme: light;
  ${lightVars}
}

#dsh-rc-dir-picker::backdrop {
  background: var(--dp-scrim);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

#dsh-rc-dir-picker[data-fallback="true"] {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  width: 100vw;
  height: 100dvh;
  max-height: 100dvh;
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--dp-scrim);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  padding: 16px;
}

#dsh-rc-dir-picker[data-fallback="true"] > .dsh-rc-dp-card {
  width: min(500px, 100%);
  height: min(560px, 100%);
}

#dsh-rc-dir-picker *,
#dsh-rc-dir-picker *::before,
#dsh-rc-dir-picker *::after {
  box-sizing: border-box;
}

:where(#dsh-rc-dir-picker button, #dsh-rc-dir-picker input) {
  font: inherit;
  color: inherit;
}

#dsh-rc-dir-picker .dsh-rc-dp-card:focus {
  outline: none;
}

#dsh-rc-dir-picker button:focus-visible,
#dsh-rc-dir-picker input:focus-visible {
  outline: 2px solid var(--dp-accent);
  outline-offset: 2px;
}

.dsh-rc-dp-card {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: var(--dp-bg);
  color: var(--dp-ink);
  border-radius: 20px;
  box-shadow: var(--dp-modal-shadow);
  overflow: hidden;
  animation: dsh-rc-dp-modal-in 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}

.dsh-rc-dp-grabber {
  display: none;
  justify-content: center;
  padding: 10px 0 4px;
  flex: none;
}

.dsh-rc-dp-grabber::before {
  content: "";
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: var(--dp-line-strong);
}

.dsh-rc-dp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 16px 14px 10px 20px;
  flex: none;
}

.dsh-rc-dp-title {
  margin: 0;
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -0.02em;
  line-height: 1.3;
  color: var(--dp-ink);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-rc-dp-head-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.dsh-rc-dp-icon-btn {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--dp-muted);
  width: 40px;
  height: 40px;
  min-width: 40px;
  min-height: 40px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.dsh-rc-dp-icon-btn:hover:not(:disabled) {
  background: var(--dp-surface);
  color: var(--dp-ink);
}

.dsh-rc-dp-icon-btn:active:not(:disabled) {
  background: var(--dp-surface-hover);
}

.dsh-rc-dp-icon-btn:disabled {
  opacity: 0.36;
  cursor: not-allowed;
}

.dsh-rc-dp-icon-btn[aria-expanded="true"] {
  background: var(--dp-accent-soft);
  color: var(--dp-accent-ink);
}

.dsh-rc-dp-nav {
  padding: 0 16px 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: none;
}

.dsh-rc-dp-pathbar {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 44px;
  padding: 4px 6px;
  border-radius: 12px;
  background: var(--dp-surface);
  border: 1px solid var(--dp-line);
  transition: border-color 0.15s ease;
}

.dsh-rc-dp-pathbar[data-editing="true"] {
  border-color: var(--dp-accent-border);
}

.dsh-rc-dp-pathbar > .dsh-rc-dp-icon-btn {
  width: 34px;
  height: 34px;
  min-width: 34px;
  min-height: 34px;
  border-radius: 8px;
}

.dsh-rc-dp-crumbs {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 0 2px;
  font-size: 13px;
}

.dsh-rc-dp-crumbs::-webkit-scrollbar {
  display: none;
}

.dsh-rc-dp-crumb-sep {
  color: var(--dp-subtle);
  flex: none;
  padding: 0 1px;
  user-select: none;
}

.dsh-rc-dp-crumb {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--dp-muted);
  padding: 5px 6px;
  border-radius: 7px;
  white-space: nowrap;
  flex: none;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.dsh-rc-dp-crumb:hover {
  background: var(--dp-row-hover);
  color: var(--dp-ink);
}

.dsh-rc-dp-crumb[aria-current="location"] {
  color: var(--dp-ink);
  font-weight: 600;
}

.dsh-rc-dp-path-form {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
}

.dsh-rc-dp-path-form[hidden],
.dsh-rc-dp-crumbs[hidden] {
  display: none;
}

.dsh-rc-dp-path-input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--dp-ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  font-size: 13px;
  padding: 4px;
  outline: none;
}

.dsh-rc-dp-path-input:focus-visible {
  outline: none;
}

.dsh-rc-dp-inline-err {
  font-size: 12.5px;
  line-height: 1.4;
  padding: 7px 10px;
  border-radius: 9px;
  background: var(--dp-danger-soft);
  color: var(--dp-danger);
  overflow-wrap: anywhere;
}

.dsh-rc-dp-inline-err[hidden] {
  display: none;
}

.dsh-rc-dp-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.dsh-rc-dp-quick {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 2px 0;
}

.dsh-rc-dp-quick::-webkit-scrollbar {
  display: none;
}

.dsh-rc-dp-vdiv {
  width: 1px;
  height: 14px;
  background: var(--dp-line-strong);
  flex: none;
  margin: 0 2px;
}

.dsh-rc-dp-pill {
  appearance: none;
  border: 1px solid transparent;
  background: var(--dp-surface);
  color: var(--dp-muted);
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 550;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  flex: none;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
}

.dsh-rc-dp-pill:hover {
  background: var(--dp-surface-hover);
  color: var(--dp-ink);
}

.dsh-rc-dp-pill[data-active="true"],
.dsh-rc-dp-pill[aria-pressed="true"] {
  background: var(--dp-accent-soft);
  border-color: var(--dp-accent-border);
  color: var(--dp-accent-ink);
}

.dsh-rc-dp-hidden-btn {
  background: transparent;
  border-color: var(--dp-line);
}

.dsh-rc-dp-divider {
  height: 1px;
  background: var(--dp-line);
  flex: none;
}

.dsh-rc-dp-create-wrap {
  padding: 10px 16px 4px;
  flex: none;
  animation: dsh-rc-dp-slide-down 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}

.dsh-rc-dp-create-wrap[hidden] {
  display: none;
}

.dsh-rc-dp-create-form {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 12px;
  background: var(--dp-surface);
  border: 1px solid var(--dp-accent-border);
}

.dsh-rc-dp-create-glyph {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--dp-accent-soft);
  color: var(--dp-accent-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.dsh-rc-dp-create-input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--dp-ink);
  font-size: 14px;
  padding: 6px 2px;
  outline: none;
}

.dsh-rc-dp-create-input:focus-visible {
  outline: none;
}

.dsh-rc-dp-create-cancel,
.dsh-rc-dp-create-submit {
  appearance: none;
  border: 0;
  height: 34px;
  padding: 0 11px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  flex: none;
}

.dsh-rc-dp-create-cancel {
  background: transparent;
  color: var(--dp-muted);
}

.dsh-rc-dp-create-cancel:hover {
  background: var(--dp-row-hover);
  color: var(--dp-ink);
}

.dsh-rc-dp-create-submit {
  background: var(--dp-primary-bg);
  color: var(--dp-primary-ink);
}

.dsh-rc-dp-create-submit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dsh-rc-dp-create-err {
  margin-top: 6px;
  padding: 0 4px;
  font-size: 12px;
  color: var(--dp-danger);
}

.dsh-rc-dp-create-err[hidden] {
  display: none;
}

.dsh-rc-dp-body {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px 10px;
}

.dsh-rc-dp-loading-pill {
  position: sticky;
  top: 4px;
  z-index: 2;
  width: max-content;
  margin: 0 auto 6px;
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--dp-surface);
  border: 1px solid var(--dp-line-strong);
  color: var(--dp-muted);
  font-size: 12px;
  font-weight: 550;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
}

.dsh-rc-dp-loading-pill[hidden] {
  display: none;
}

.dsh-rc-dp-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dsh-rc-dp-row {
  appearance: none;
  border: 0;
  background: transparent;
  width: 100%;
  min-height: 48px;
  padding: 8px 10px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease, transform 0.1s ease;
}

.dsh-rc-dp-row:hover {
  background: var(--dp-row-hover);
}

.dsh-rc-dp-row:active {
  background: var(--dp-row-active);
  transform: scale(0.994);
}

.dsh-rc-dp-row-icon {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  background: var(--dp-folder-bg);
  color: var(--dp-folder-ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.dsh-rc-dp-row-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 14.5px;
  font-weight: 520;
  color: var(--dp-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-rc-dp-row[data-hidden-entry="true"] .dsh-rc-dp-row-icon,
.dsh-rc-dp-row[data-hidden-entry="true"] .dsh-rc-dp-row-name {
  opacity: 0.62;
}

.dsh-rc-dp-row-chevron {
  color: var(--dp-subtle);
  flex: none;
}

.dsh-rc-dp-truncated {
  padding: 10px 12px 6px;
  text-align: center;
  font-size: 12px;
  color: var(--dp-muted);
}

.dsh-rc-dp-state {
  min-height: 190px;
  padding: 28px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
}

.dsh-rc-dp-state-glyph {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  background: var(--dp-surface);
  color: var(--dp-subtle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 2px;
}

.dsh-rc-dp-state-title {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--dp-ink);
}

.dsh-rc-dp-state-desc {
  font-size: 12.5px;
  color: var(--dp-muted);
  max-width: 260px;
  line-height: 1.5;
}

.dsh-rc-dp-state-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}

.dsh-rc-dp-state-btn {
  appearance: none;
  border: 1px solid var(--dp-line-strong);
  background: var(--dp-surface);
  color: var(--dp-ink);
  min-height: 38px;
  padding: 0 14px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 560;
  cursor: pointer;
}

.dsh-rc-dp-state-btn:hover {
  background: var(--dp-surface-hover);
}

.dsh-rc-dp-footer {
  flex: none;
  border-top: 1px solid var(--dp-line);
  background: var(--dp-bg);
  padding: 12px 16px calc(16px + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-rc-dp-target {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 9px;
  background: var(--dp-surface);
  color: var(--dp-muted);
  font-size: 12px;
  min-width: 0;
}

.dsh-rc-dp-target-label {
  flex: none;
}

.dsh-rc-dp-target-path {
  flex: 1 1 auto;
  min-width: 0;
  margin-left: auto;
  text-align: right;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  color: var(--dp-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  unicode-bidi: plaintext;
}

.dsh-rc-dp-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dsh-rc-dp-cancel {
  appearance: none;
  border: 1px solid var(--dp-line-strong);
  background: transparent;
  color: var(--dp-ink);
  min-height: 44px;
  padding: 0 18px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 560;
  cursor: pointer;
  flex: none;
  transition: background-color 0.14s ease;
}

.dsh-rc-dp-cancel:hover {
  background: var(--dp-surface);
}

.dsh-rc-dp-select {
  appearance: none;
  border: 0;
  background: var(--dp-primary-bg);
  color: var(--dp-primary-ink);
  min-height: 44px;
  padding: 0 18px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 620;
  cursor: pointer;
  flex: 1 1 auto;
  min-width: 0;
  transition: background-color 0.14s ease, opacity 0.14s ease;
}

.dsh-rc-dp-select:hover:not(:disabled) {
  background: var(--dp-primary-hover);
}

.dsh-rc-dp-select:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.dsh-rc-dp-toast {
  position: absolute;
  bottom: calc(118px + env(safe-area-inset-bottom));
  left: 50%;
  transform: translate(-50%, 6px);
  z-index: 5;
  padding: 7px 14px;
  border-radius: 999px;
  background: var(--dp-primary-bg);
  color: var(--dp-primary-ink);
  font-size: 12.5px;
  font-weight: 560;
  white-space: nowrap;
  max-width: calc(100% - 32px);
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.18s ease, transform 0.18s ease;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.22);
}

.dsh-rc-dp-toast[data-open="true"] {
  opacity: 1;
  transform: translate(-50%, 0);
}

@media (max-width: 600px), (pointer: coarse) {
  #dsh-rc-dir-picker {
    width: 100vw;
    max-width: 100vw;
    height: min(78dvh, 680px);
    max-height: calc(var(--dp-visible, 100dvh) - 8px);
    bottom: var(--dp-bottom, 0px);
    margin: auto auto 0;
  }

  #dsh-rc-dir-picker[data-fallback="true"] {
    align-items: flex-end;
    top: auto;
    bottom: var(--dp-bottom, 0px);
    height: var(--dp-visible, 100dvh);
    padding: 0;
  }

  #dsh-rc-dir-picker[data-fallback="true"] > .dsh-rc-dp-card {
    width: 100%;
    height: min(78dvh, 680px, 100%);
  }

  .dsh-rc-dp-card {
    border-radius: 24px 24px 0 0;
    box-shadow: var(--dp-sheet-shadow);
    animation-name: dsh-rc-dp-sheet-in;
  }

  .dsh-rc-dp-grabber {
    display: flex;
  }

  .dsh-rc-dp-head {
    padding: 6px 12px 10px 20px;
  }

  .dsh-rc-dp-icon-btn {
    width: 44px;
    height: 44px;
    min-width: 44px;
    min-height: 44px;
  }

  .dsh-rc-dp-pathbar > .dsh-rc-dp-icon-btn {
    width: 38px;
    height: 38px;
    min-width: 38px;
    min-height: 38px;
  }

  .dsh-rc-dp-pill {
    height: 32px;
    padding: 0 11px;
  }

  .dsh-rc-dp-path-input,
  .dsh-rc-dp-create-input {
    font-size: 16px;
  }

  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-card { overflow-y:auto; overscroll-behavior:contain; scroll-padding-bottom:64px }
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-grabber,
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-target { display:none }
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-head,
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-nav,
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-create-wrap { padding:4px 12px }
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-body { min-height:56px }
  #dsh-rc-dir-picker[data-compact] .dsh-rc-dp-footer {
    position:sticky; bottom:0; z-index:3; padding:6px 12px max(6px,env(safe-area-inset-bottom));
  }
}

@keyframes dsh-rc-dp-sheet-in {
  from {
    opacity: 0.4;
    transform: translateY(28px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes dsh-rc-dp-modal-in {
  from {
    opacity: 0;
    transform: translateY(10px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes dsh-rc-dp-slide-down {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  #dsh-rc-dir-picker *,
  .dsh-rc-dp-card {
    animation: none !important;
    transition: none !important;
  }
}
`
