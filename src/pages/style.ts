export const PAGE_CSS = `
:root {
  color-scheme: light dark;
  --rc-accent: #D97757;
  --rc-accent-hover: #C86748;
  --rc-accent-ink: #FFFFFF;
  --rc-bg: #FFFFFF;
  --rc-ink: #0F1115;
  --rc-muted: #61666B;
  --rc-faint: #818588;
  --rc-line: rgba(0,0,0,.12);
  --rc-fill: #F5F6F7;
  font-family: -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Helvetica Neue",Helvetica,Arial,sans-serif;
  background: var(--rc-bg);
  color: var(--rc-ink);
  -webkit-text-size-adjust: 100%;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 24px;
  padding-top: max(24px,env(safe-area-inset-top));
  padding-bottom: max(24px,env(safe-area-inset-bottom));
  padding-left: max(24px,env(safe-area-inset-left));
  padding-right: max(24px,env(safe-area-inset-right));
}

.card {
  background: var(--rc-bg);
  border: 1px solid var(--rc-line);
  border-radius: 16px;
  padding: 24px;
  max-width: 440px;
  width: 100%;
  box-shadow: 0 10px 32px rgba(15,17,21,.06);
}

.eyebrow {
  color: var(--rc-faint);
  font-size: 13px;
}

h1 {
  font-size: 26px;
  font-weight: 500;
  line-height: 1.25;
  margin: 12px 0 8px;
}

p {
  font-size: 14px;
  line-height: 1.7;
  color: var(--rc-muted);
  margin: 0 0 16px;
}

a {
  color: var(--rc-accent);
  font-size: 14px;
}

button {
  background: var(--rc-accent);
  border: 0;
  color: var(--rc-accent-ink);
  border-radius: 12px;
  padding: 0 20px;
  min-height: 44px;
  font: inherit;
  font-size: 15px;
  font-weight: 500;
  width: 100%;
  cursor: pointer;
}

button:hover {
  background: var(--rc-accent-hover);
}

button:disabled {
  background: var(--rc-fill);
  color: var(--rc-faint);
  cursor: default;
}

label {
  display: block;
  font-size: 13px;
  color: var(--rc-muted);
  margin-bottom: 8px;
}

input {
  width: 100%;
  height: 48px;
  margin: 0 0 16px;
  border: 1px solid var(--rc-line);
  border-radius: 8px;
  background: var(--rc-fill);
  color: var(--rc-ink);
  text-align: center;
  font: 500 24px ui-monospace,SFMono-Regular,Menlo,monospace;
  letter-spacing: .24em;
}

input:focus-visible,
button:focus-visible {
  outline: 2px solid var(--rc-accent);
  outline-offset: 2px;
}

.status {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 20px 0 0;
  color: var(--rc-ink);
  font-size: 14px;
  line-height: 1.6;
}

.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--rc-accent);
}

small {
  display: block;
  margin-top: 12px;
  color: var(--rc-faint);
  font-size: 13px;
  line-height: 1.7;
  word-break: break-word;
}

code {
  font-size: 12px;
  word-break: break-all;
}

[hidden] {
  display: none !important;
}

@media (prefers-color-scheme:dark) {
  :root {
    --rc-bg: #151517;
    --rc-ink: #F9FAFB;
    --rc-muted: #ADB2B8;
    --rc-faint: #ADB2B8;
    --rc-line: rgba(255,255,255,.16);
    --rc-fill: #353638;
  }
}

.language {
  width: auto;
  background: transparent;
  color: var(--rc-ink);
  padding-inline: 10px;
}

.language:hover {
  background: var(--rc-fill);
}
`
