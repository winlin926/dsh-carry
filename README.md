<p align="center">
  <img src="assets/hero-en.webp" alt="DSH Carry" />
</p>

<p align="center">
  An open-source remote control plugin for <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> (DSH) — continue sessions, approve tool calls, and preview files from the Android app or a mobile browser.
</p>

<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="#android-app"><img src="https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white" height="20" alt="Android 8.0+" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>

<p align="center">
  English · <a href="README.zh.md">简体中文</a> &nbsp;|&nbsp; <strong><a href="#quick-start">Quick start</a> · <a href="#android-app">Android app</a> · <a href="#remote-access">Remote access</a> · <a href="docs/architecture.en.md">Architecture</a></strong>
</p>

## App preview

![](assets/gallery-en.webp)

## Quick start

Only your computer needs the plugin. Put your phone and computer on the same Wi-Fi for your first connection.

### 1. Install the plugin

In DSH desktop, open **Plugins → Add Plugin**, install [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/), and restart DSH.

<details>
<summary>CLI / dsh web installation</summary>

Run on the computer running DSH (replace `default` with your profile name if needed):

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

Restart the corresponding instance. [Compatibility](#compatibility) · [Remote Linux / SSH server](docs/remote-linux.en.md)

</details>

You can also pass the [AI setup guide](docs/ai-setup.en.md) to your local AI assistant to check the environment and install with your approval.

### 2. Scan to pair

In the DSH sidebar on your computer, open **Remote Control → Connection & Devices** and click **Enable**. When **Same Wi-Fi only** appears, scan the code from a phone on that network.

- **Mobile browser** (iPhone / iPad / Android): scan with your camera and open the link—no app required.
- **[Android app](#android-app)**: open the app and tap **Scan** to add the computer.

![](assets/carry-en.png)

### 3. Approve on your computer

Verify the device name and click **Allow** on your computer. Your phone immediately syncs to the active session.

> A paired device shares your DSH permissions. Approve only devices you own and keep pairing codes and links private.

## Highlights

- **Follow tasks live:** Read streaming replies and tool output, answer questions, and approve next steps.
- **Remote workspaces:** Browse computer folders, switch drives, create folders, and add workspaces directly on your phone without desktop chooser dialogs.
- **File previews** open interactive HTML and documents such as XML in a sandbox. Pages can load companion files and public HTTPS resources. If a page requests other local files, return to the chat to review them. Grant access for that preview only if you trust the page.
- **Stay notified:** Receive alerts for approvals, questions, and finished runs. [Requirements](#common-questions)
- **Dual-device controls:** Measure latency, pick route preferences, and toggle computer keep-awake and phone screen awake independently.

## How it connects

Tools and workspace files still run inside DSH on your computer—keep your computer online with DSH running.

![](assets/connection-en.svg)

## Android app

Built for regular use and switching between multiple computers: saved hosts, auto-reconnect, background alerts, and in-app updates. Requires Android 8.0+ (`arm64-v8a`).

1. Click **Get the App** in the desktop **Remote Control** panel (GitHub or LAN download), or grab the `.apk` from [GitHub Releases](https://github.com/winlin926/dsh-carry/releases).
2. Scan the download code with your system camera, install the APK, then scan the pairing code from inside the app.
3. Approve the app separately on your computer; existing browser pairings remain unaffected.

<details>
<summary>Gestures & navigation</summary>

- The launch wave and counter show live plugin initialization progress.
- Swipe to open or close sidebars. Wide code and tables keep horizontal swipes even at the edge. Long press text to select it. Tap **More actions** when the controls do not fit.
- If your computer has multiple routes, set your preference from the session or computer details. Temporary fallback keeps your selection. If switching could interrupt an upload or lose a draft, save your work before tapping **Switch to public**.
- With multiple computers paired, **Background alerts** shows which computer you receive alerts from.
- Press Back twice within two seconds on a loaded chat, or tap **App settings** / **Switch** in the control center, to adjust appearance, routes, cache, or switch computers.

</details>

## Remote access

Test over cellular data before leaving your desk. In **Remote Access**, click **Enable remote access** (prefers Tailscale Funnel, falls back to Cloudflare Quick Tunnel). Once **Connection & Devices** shows **Public**, scan over cellular data and match the host fingerprints on both screens before approving.

| Need | Option |
| --- | --- |
| Temporary, no account | [Cloudflare Quick Tunnel](docs/public-access-cloudflare.en.md) — uses `cloudflared`; URL resets on restart and requires re-pairing when closed. |
| Stable fixed URL | [Tailscale Funnel](docs/public-access-tailscale.en.md) — sign in to Tailscale and enable Funnel. |
| Your own domain | [Custom domain](docs/public-access-caddy.en.md), compatible with [SakuraFrp](docs/public-access-sakura.en.md) and [Cloudflare Tunnel](docs/public-access-cloudflare.en.md). |
| Self-managed relay | [Self-hosted server](docs/self-host.en.md) with `/hosts` multi-host switching (requires `1.1.0+` on both sides). |

When remote access is on, there is only one unified QR code: its anchor silently carries a LAN candidate, so phones on the same Wi-Fi pick the faster route automatically and switch back to the public address when away—no QR switching needed. If the computer cannot verify a public address, try mobile data or select **Use LAN QR** to pair on the same Wi-Fi. A failed certificate or fingerprint check disables the public QR until verification succeeds.

With multiple routes configured, click **Test latency** in the panel to compare speeds. The **Fastest** badge appears only when at least two routes have real measurements, and latency is tiered at <300 ms, 300–999 ms, and ≥1000 ms. Mobile browsers silently cache the authenticated app shell and race uncached versioned scripts against the WebRTC direct link for automatic LAN acceleration. Removing the active or last public configuration returns to LAN mode and keeps the connection switch in its previous state. If an old configuration leaves you at **Set domain**, select **Use LAN only**.

Android checks the computer's identity and access before switching addresses. It keeps public credentials off HTTP and supports independently paired LAN addresses. Retry a temporary failure or press Back to return to your computers. An explicit revocation pauses automatic connection to that address and keeps the computer's details.

## Security & privacy

- **Host-only admin:** Proxy settings, public domains, and revoking other devices are locked to the computer.
- **Instant revocation:** Revoke lost or unused devices anytime under **Connection & Devices**. Closing a temporary tunnel expires its access; long-term pairings persist.
- **Relay trust:** Tunnels and self-hosted relays are not end-to-end encrypted, and Carry operates no public relays. Use only services you run or trust.
- **Usage statistics:** Disabled by default. On first use, the desktop panel shows a lightweight consent dialog: choosing **Sure** remembers your choice and never asks again (including after updates); choosing **Not now** stays silent and asks again after a plugin update or after 7 days. Opting in sends only the date, client type, and a daily random code for deduplication—no IPs, pairing data, or conversations are stored. Remove `usage.json` from the profile directory to reset your choice.

## Compatibility

Supported versions for this build

| DeepSeek Harness | Node.js |
| --- | --- |
| 0.2.2-rc.1 and later (0.2.x) | `>=24.9.0` |
| 0.3.x (including 0.3.0 RCs) | `^24.22.3` or `>=26.13.1` |
| 0.4.0-alpha.1, 0.4.0-rc.1 | `^24.22.3` or `>=26.13.1` |

## Common questions

**Pairing link won’t open?**  
Confirm remote control is enabled and both devices are on the same LAN. On multi-NIC machines, click **Same Wi-Fi only** above the QR code to switch to a reachable adapter and rescan.

**Does it work while the computer is locked?**  
Yes. Enable **Keep computer awake** to prevent idle sleep (closing a laptop lid may still sleep). Shutting down or quitting DSH disconnects access.

**How do lock-screen alerts work?**  
Allow notifications and turn on **Background alerts** in the Android app. On iPhone/iPad, add the HTTPS URL to the Home Screen in Safari and enable alerts there. Other browsers depend on OS push support and fall back to foreground alerts.

**How do I update?**  
Click the version beside **Remote Control** to check for plugin updates. Restart DSH only if the panel says **Restart DSH to apply**. Update Android separately in App Settings. For LAN downloads, your computer prepares the APK first. The percentage shows the transfer to your phone.

## Documentation & feedback

- [Architecture](docs/architecture.en.md) · [Capabilities (ZH)](docs/features.md) · [Node protocol (ZH)](docs/public-node.md)
- [AI setup](docs/ai-setup.en.md) · [Remote Linux / SSH server](docs/remote-linux.en.md) · [Self-hosting & upgrades](docs/self-host.en.md)
- [Changelog (ZH)](CHANGELOG.md) · [Releases](https://github.com/winlin926/dsh-carry/releases) · [Issues](https://github.com/winlin926/dsh-carry/issues)

When reporting issues, include DSH and plugin versions, mobile OS, connection method, and steps to reproduce. Redact QR codes, pairing links, and tokens.

Related tool: [mobile-review](https://github.com/winlin926/mobile-review) — preview local web pages on a real phone and send annotated feedback to your coding assistant.

## Credits & license

Thanks to [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) for the early implementation. Licensed under [MIT](LICENSE).
