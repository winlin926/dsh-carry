<p align="center">
  <img src="assets/logo.png" width="96" height="96" alt="dsh-carry" />
</p>
<h1 align="center">dsh-carry</h1>
<p align="center"><strong>Continue your DSH session from the Android app or a mobile browser.</strong></p>
<p align="center">
  <a href="https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/"><img src="https://img.shields.io/static/v1?label=DSH&message=Market&color=8B4A38" height="20" alt="DSH | Market" /></a>
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/dm/@winlin926/dsh-carry?label=downloads" height="20" alt="downloads" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/package.json"><img src="https://img.shields.io/node/v/@winlin926/dsh-carry?label=node" height="20" alt="node" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>
<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/blob/main/README.md">简体中文</a> · English
</p>

DSH Carry connects your phone to DeepSeek Harness (DSH) running on your computer. Open the official DSH Web UI to continue a chat, approve a tool call, or preview a file. Keep DSH running and your computer awake while you work remotely.

- **Android app** · Save multiple computers, auto-connect to your usual one, and swipe from either edge to open a sidebar.
- **Mobile browser** · Scan to connect on iPhone, iPad, or Android. Add the page to your Home Screen for quicker access.
- **One-click remote access & route latency probing**: Start free remote access via Tailscale Funnel (persistent HTTPS) or `cloudflared` (zero-account temporary tunnel), or save multiple custom domains (FRP / ZeroNews / cpolar / Caddy / DDNS), test latency in parallel, and switch to the fastest route in one click.
- **Dedicated mobile control center & dual-device keep-awake**: Switch LAN/public route preference, toggle **Keep computer awake** and **Keep phone screen awake** (synced both ways, allows screen dimming and locking), rename or unpair only the current phone, and receive alerts for approvals and completed tasks.
- **Strict host/phone security boundary**: Match host fingerprints on both screens during first public pairing; sensitive settings (proxy, forwarding port, custom domains, revoking other devices, or turning off remote control) stay locked to the computer.

<p align="center">
  <img src="assets/desktop-connect.png" width="760" alt="Desktop Remote Control panel Connection & Devices tab" />
</p>
<p align="center"><em>Connection &amp; Devices · QR pairing and 3-step onboarding guide (QR code is an example).</em></p>

<p align="center">
  <img src="assets/desktop-public.png" width="760" alt="Desktop Remote Control panel Remote Access tab" />
</p>
<p align="center"><em>Remote Access · Test latency, manage domains, and choose a relay.</em></p>

## 📦 Install and pair your phone

> DSH Carry 1.3.0 supports DSH `0.2.x` from `0.2.2-rc.1` (Node.js `>=24.9.0`), DSH `0.3.x` including the `0.3.0` release candidates, and DSH `0.4.0-alpha.1`. For the latter two, use Node.js `^24.22.3 || >=26.13.1`.

### Option 1: Let your local AI set it up (recommended)

Send this prompt to your local AI assistant (DSH, Claude Code, Cursor, etc.)—it checks your environment first and installs only after you confirm:

```text
Read https://raw.githubusercontent.com/winlin926/dsh-carry/main/docs/ai-setup.en.md
Run a read-only check on my machine and tell me the simplest connection option.
Wait for my confirmation before installing and configuring dsh-carry.
```

See the full [AI Setup Guide](docs/ai-setup.en.md).

### Option 2: Manual install

- **DSH Desktop**: Open **Plugins → Add plugin** and search for `@winlin926/dsh-carry`.
- **DSH CLI / `dsh web`**: Run the command below (replace `default` with your profile name such as `default` or `web`), then restart DSH:

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

### Pair your phone

**Android app (Android 8.0+, arm64-v8a)** · Open **Get the Android App** in the desktop panel and scan the download code. Choose GitHub or a LAN download when available. You can also get the APK from [GitHub Releases](https://github.com/winlin926/dsh-carry/releases). Install it, then use the scanner inside the app for the pairing code below.

**Mobile browser** · Go straight to the steps below. Existing browser users can keep their pairing. Pair separately if you switch to the app.

1. Open **Remote Control** in the DSH sidebar and click **Enable** under **Connection & Devices** (same Wi‑Fi works immediately; if your computer has multiple network interfaces, click the **Same Wi-Fi** dropdown above the QR code to switch addresses).
2. For access outside your Wi‑Fi, click **Enable remote** or open **Remote Access** to configure Tailscale, Cloudflare, custom domains, or a self-hosted relay.
3. Scan the pairing code in the app or open the pairing link in your browser. Check the device name on the computer. For public access, also compare the fingerprints on both screens before approving.

> Only approve devices you trust. A paired device can operate DSH with your desktop permissions. Revoke lost devices from the desktop panel.

Click the computer name to rename it. **Enable** and **Turn off** control Remote Control and remember your last connection state across DSH restarts (off by default on first install; turning it off keeps your saved device authorizations).

Click the version next to the title to check for updates. Confirm an update to install it, then restart DSH when prompted.

## 📱 What you can do from your phone

| Scenario | On your phone |
| --- | --- |
| A long task runs after you step away | Follow streaming output, send follow-ups, and toggle **Keep phone screen awake** |
| Tool approval or AI question is waiting | Review and approve directly; away notifications auto-dismiss once handled on desktop |
| Reviewing generated files or pages | Download workspace files or preview HTML pages directly in the browser |
| Moving between Wi‑Fi and cellular | Configure public access first. Carry checks available routes and tries to reconnect after a network change. |
| Multiple computers | Save each computer in the Android app, or use `/hosts` on a self-hosted relay in your browser. |

<p align="center">
  <img src="assets/mobile-control-center.png" width="260" alt="Dedicated mobile control center: keep computer awake, route preference, notifications & screen, and this phone management" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="assets/demo.gif" width="260" alt="26-second screen recording: answering a question card, watching tool output, and opening HTML preview" />
</p>
<p align="center"><em>Left: Mobile Control Center · Right: 26s recording (question card · tool output · HTML preview)</em></p>

<details>
<summary><strong>Show more phone screenshots (7 images)</strong></summary>

<p align="center">
  <img src="assets/mobile-tools.jpg" width="31%" alt="Workspace tools on the phone" />
  <img src="assets/mobile-html-preview.jpg" width="31%" alt="Workspace HTML preview on the phone" />
  <img src="assets/mobile-chat.jpg" width="31%" alt="Ongoing conversation on the phone" />
</p>
<p align="center"><em>Workspace tools · HTML preview · Ongoing conversation</em></p>

<p align="center">
  <img src="assets/mobile-boot.png" width="23%" alt="Boot screen preview" />
  <img src="assets/mobile-session.jpg" width="23%" alt="New DSH session on phone" />
  <img src="assets/mobile-settings.png" width="23%" alt="DSH settings on phone" />
  <img src="assets/relay-hosts.png" width="23%" alt="Self-hosted /hosts multi-host switcher" />
</p>
<p align="center"><em>Boot screen · New session · Settings · Multi-host switcher (/hosts)</em></p>

</details>

## 🌐 Connecting from another network

Choose a connection under **Remote Access** and click **Test latency**. Only verified gateways and relays are ranked. When the Cloudflare tunnel is off, its edge estimate is shown for reference only.

| Option | Best for | Details & Guides |
| --- | --- | --- |
| **One-click remote access (Recommended)** | Zero domain or VPS setup | Uses Tailscale Funnel for a persistent free HTTPS URL when signed in, or falls back to a zero-account `cloudflared` temporary tunnel. [Tailscale 3-minute guide](docs/public-access-tailscale.en.md#3-minute-tailscale-setup-for-beginners-with-one-click-public-access) |
| **Custom domains (Multi-domain)** | FRP / ZeroNews / cpolar / Cloudflare Tunnel / Caddy / DDNS | Forward to `127.0.0.1:43128` (click the port to customize per DSH profile and avoid multi-instance conflicts); save multiple domains, probe latency in parallel, and auto-renew ACME certificates. [Cloudflare](docs/public-access-cloudflare.en.md) · [Caddy](docs/public-access-caddy.en.md) · [SakuraFrp](docs/public-access-sakura.en.md) |
| **Self-hosted server (`remote-server`)** | Your own VPS or switching across multiple computers | One-command Docker Compose setup on your own VPS or server with `/hosts` multi-host switching. [Self-hosted server guide](docs/self-host.en.md) |

<details>
<summary><strong>Self-hosted server quick start (Docker Compose)</strong></summary>

Requires Docker Engine 24+ and Compose v2 with TCP `80`/`443` open:

```sh
git clone https://github.com/winlin926/dsh-carry.git && cd dsh-carry/remote-server
cp .env.example .env   # set SITE_ADDRESS, PUBLIC_ORIGIN (https://...), and ACME_EMAIL
docker compose up -d --build
```

> Starting with 1.1.0, the relay tunnel protocol is v2 and pairing claims require a device possession proof; upgrade the desktop plugin and `remote-server` to `1.1.0` or later together. See [Self-Hosted Server guide](docs/self-host.en.md#6-upgrade) for upgrade and backup notes.

</details>

<details>
<summary><strong>FAQ: Mobile push notifications, SSH tunnels &amp; remote Linux hosts</strong></summary>

- **Which phones support lock-screen push notifications?**
  - **iOS / iPadOS**: Open the HTTPS remote URL in Safari and choose **Add to Home Screen** (native APNs push).
  - **Android**: Browsers with Google Play Services / FCM reachability support background Web Push; devices without GMS automatically fall back to direct foreground notifications.
- **What if a device ships a locked old System WebView (e.g. Huawei/Honor Chromium 99)?**
  - The Android app bundles **GeckoView 150** (`arm64-v8a`, package `com.winlin926.dshcarry`) directly, with native CSS Anchor Positioning and modern rendering—no System WebView updates or compatibility polyfills required. Build it locally with `./gradlew assembleDebug`.
  - The main session displays the official DSH web UI and plugins on a native SurfaceView. While the app process stays alive, returning to the foreground reconnects the display and keeps the current page. File previews use a separate browser session without the main session’s native bridge.
- **What do the wave and numbers on the Android launch screen mean?**
  - The wave follows loading progress and settles while the app waits. During plugin initialization, the counter shows how many plugins have been processed out of the total. The tagline and status messages follow the system language, with Chinese for Chinese locales and English for all others.
- **How does Android Back work?**
  - Back clears a text selection or dismisses the keyboard, search, submenus, dialogs, drawers, and detail pages one layer at a time. Hiding the keyboard clears the selection in the chat input and keeps the draft. From Trajectory, Context, Team, or another session view, Back goes straight to Chat.
  - To return to the host list, press Back twice within two seconds on the same fully loaded chat screen. This also works for a new chat connected to a workspace. Press Back twice again on the host list to put the app in the background. Both hints disappear when you leave their screen.
  - Repeated Back presses do not exit while the page is loading, a plugin view is unrecognized, or the native bridge is unavailable. You can also switch computers from the remote control panel. Pairing and connection error pages retain their own Back behavior.
  - With Better Sidebar, Back closes the “+” menu before folding the bottom workbench. Open files and side chat tabs stay in place.
  - If several messages have “More actions” open, Back collapses the most recently opened visible row first. Actions in progress continue running.
- **SSH tunnels or remote Linux servers?**
  - Forward with `ssh -R 127.0.0.1:43128:127.0.0.1:43128` behind Caddy ([Caddy guide](docs/public-access-caddy.en.md)), or install `dsh-carry` directly on the remote Linux host running DSH.

</details>

> **🔒 Security boundary: approve only devices you trust**
>
> - A paired phone has privileges close to local DSH access; you can rename or revoke any device from your computer at any time.
> - Public relays and tunnel providers terminate TLS and can inspect forwarded traffic. This project operates no public servers—only use relays or tunnels you host or explicitly trust.

More guides: [AI Setup Guide](docs/ai-setup.en.md) · [Self-hosting guide](docs/self-host.en.md) · [Public node protocol (Chinese)](docs/public-node.md) · [Plugin capabilities (Chinese)](docs/features.md) · [Release notes (Chinese)](docs/release-notes.md) · [Changelog](CHANGELOG.md)

## Related tools

[mobile-review](https://github.com/winlin926/mobile-review): preview a local dev server on a real phone and hand element-level notes to a coding agent over MCP.

## 📄 Credits and license

Thanks to [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) for the early implementation. MIT license; copyright notice in [LICENSE](LICENSE).
