<img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/logo.png" width="112" height="112" alt="dsh-carry" />
<h1>dsh-carry</h1>
<p><strong>Pick up your DSH session on your phone.</strong></p>
<p>
  <a href="https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/"><img src="https://img.shields.io/static/v1?label=DSH&message=Market&color=8B4A38" height="20" alt="DSH | Market" /></a>
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/dm/@winlin926/dsh-carry?label=downloads" height="20" alt="downloads" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/package.json"><img src="https://img.shields.io/node/v/@winlin926/dsh-carry?label=node" height="20" alt="node" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>
<p>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/README.md">简体中文</a> · English
</p>

`dsh-carry` is a remote-control plugin for DeepSeek Harness (DSH) that lets you reach your running DSH instance from a phone browser. After a one-time QR scan pairing, you can continue conversations, approve tool calls, download workspace files, and preview HTML outputs—everything served directly by your host computer.

- **Scan and go in your phone browser**: No native mobile app required—continue chats, approve tools, and preview workspace files immediately.
- **One-click public access with no domain or VPS**: With Tailscale installed, one click sets up a free, stable HTTPS URL (or falls back automatically to a temporary `cloudflared` tunnel).
- **One QR code for LAN and public access**: When you open the public entry on the same local network, the plugin can establish a direct WebRTC channel. When routes change, it reconnects automatically after a brief interruption.
- **Host fingerprint verification**: Confirm matching fingerprints on both screens during first public pairing, and rename or revoke any device from your computer.

<p align="center"><img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/demo.gif" width="320" alt="Screen recording: answering a question card, watching a tool run, and opening an HTML preview on a phone" /></p>
<p align="center"><em>26-second phone recording: question card · tool output · workspace HTML preview</em></p>

## 📦 Install and pair your phone

> Requirements: Node.js `>= 24.9.0` and DSH `>= 0.2.2-rc.1` (`< 0.3.0`).

> **🤖 Want AI to check your setup and install it for you?** Send this prompt to your local AI assistant (DSH, Claude Code, Cursor, etc.)—it will inspect your environment read-only first, recommend the simplest route, and configure everything after you confirm:
>
> ```text
> Please read https://raw.githubusercontent.com/winlin926/dsh-carry/main/docs/ai-setup.en.md first. Run a read-only check on my machine's environment and installed tools, tell me the simplest connection option, and wait for my confirmation before installing and configuring dsh-carry.
> ```
>
> Or read the full [AI Setup Guide](docs/ai-setup.en.md).

Install the plugin on the computer you want to reach:

- **DSH Desktop**: Open **Plugins → Add plugin** and search for `@winlin926/dsh-carry`.
- **DSH CLI / `dsh web`**: Run the command below (replace `default` with your profile name if different—common values are `default` or `web`; check your DSH config), then restart or reload DSH:

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

Pair in three steps:

1. Open **Remote Control** in the DSH sidebar on your computer and choose how to pair.
   - **Local network**. Connect both devices to the same LAN. Your computer can use Ethernet while your phone uses the router's Wi‑Fi. Click **Enable Remote Control** under **Connection & Devices**. If the scan does not connect, use **Can't connect after scanning? Try another address** to switch the main QR code.
   - **Public gateway**. Use **One-click public access** under **Network & Public**. If you have a fixed domain, save it first and turn on **Enable public entry**. If Remote Control is off, enable it under **Connection & Devices**.
   - **Self-hosted relay**. Add the relay under **Network & Public → Self-hosted relay**, verify the node fingerprint, and select it as the current node. Then enable the public entry and Remote Control.
2. Scan the QR code under **Connection & Devices**. A code marked **Public entry** works for first-time pairing over cellular data or another Wi‑Fi network. Match the host fingerprint on both devices and confirm on your phone. Then check the device name on your computer and click **Allow connection**.
3. Resume any existing session in your phone browser; you can rename or revoke paired devices at any time under **Authorized devices** on your computer.

The desktop panel is organized into two tabs: **Connection & Devices** (QR pairing hero card, authorized devices, public access summary, and host fingerprint/updates) and **Network & Public** (one-click public access, fixed domain & copyable tunnel commands, self-hosted relay, plus collapsed outbound proxy & LAN HTTPS settings). Phones connect directly via browser with no built-in SSH client or stored SSH credentials.

Need access outside your local network? See [Connecting from another network](#-connecting-from-another-network).

<details>
<summary><strong>Show the computer plugin panel (2 images)</strong></summary>

<p align="center"><img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/desktop-connect.png" width="720" alt="Computer Remote Control panel Connection & Devices tab: QR hero card, authorized devices, public routing summary, and host version" /></p>
<p align="center"><em>Tab 1 — Connection &amp; Devices: QR pairing · authorized devices · public summary · host &amp; version</em></p>

<p align="center"><img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/desktop-public.png" width="720" alt="Computer Remote Control panel Network & Public tab: one-click public access, fixed domain & tunnel commands, and self-hosted relay" /></p>
<p align="center"><em>Tab 2 — Network &amp; Public: one-click public · fixed domain &amp; commands · self-hosted relay · advanced network</em></p>

</details>

## 📱 What you can do from your phone

<table align="center">
  <tr><th>When…</th><th>On your phone</th></tr>
  <tr><td>A long task is still running after you step away</td><td>Open the same session, follow streaming replies, and send follow-ups.</td></tr>
  <tr><td>A tool call is waiting for confirmation</td><td>Inspect the request in the synced host UI and approve or decline it.</td></tr>
  <tr><td>You want to review generated files or pages</td><td>Download workspace files directly or preview HTML outputs in the browser.</td></tr>
  <tr><td>You are away from home or off Wi‑Fi</td><td>Click <strong>One-click public access</strong> on your computer (or bind your own domain) and connect over cellular.</td></tr>
  <tr><td>Both public and LAN routes are configured</td><td>The public entry can establish a direct WebRTC channel on the same local network. It reconnects automatically after a brief interruption when routes change, without another scan.</td></tr>
</table>

<p align="center">
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/mobile-tools.jpg" width="31%" alt="Workspace tools on the phone" />
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/mobile-html-preview.jpg" width="31%" alt="A workspace HTML preview on the phone" />
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/mobile-chat.jpg" width="31%" alt="An existing conversation with its message input on the phone" />
</p>
<p align="center"><em>Workspace tools · HTML preview · Ongoing conversation</em></p>

<details>
<summary><strong>Show more phone screenshots (4 images)</strong></summary>

<p align="center">
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/mobile-boot.png" width="23%" alt="Boot screen preview with a theme selector while DSH checks plugins" />
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/mobile-session.jpg" width="23%" alt="A new DSH session in the phone browser" />
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/mobile-settings.png" width="23%" alt="DSH general settings on the phone" />
  <img src="https://raw.githubusercontent.com/winlin926/dsh-carry/main/assets/relay-hosts.png" width="23%" alt="Self-hosted relay /hosts multi-host switcher showing online and offline computers" />
</p>
<p align="center">Boot screen preview · New session · Settings · Multi-host switcher (/hosts)</p>

</details>

## 🌐 Connecting from another network

Pick any option below (no router port forwarding required):

**Recommended for quick setup — no domain or VPS?** Open **Network & Public → One-click public access** and the plugin detects your local tools, opens the tunnel, and verifies your host fingerprint automatically:

- **Tailscale installed and signed in** (recommended; free for non-commercial personal use): runs `tailscale funnel` to obtain a stable `*.ts.net` HTTPS URL and saves it across restarts. New to Tailscale? Follow the [3-minute beginner setup guide](docs/public-access-tailscale.en.md#3-minute-tailscale-setup-for-beginners-with-one-click-public-access).
- **`cloudflared` installed** (automatic fallback when Tailscale is unavailable): opens a temporary `*.trycloudflare.com` tunnel with no domain or account; authorizations stay in memory, cookies last at most 24 hours, and the entry is gone once you turn Remote Control off or restart DSH.
- **Neither installed**: on Windows and macOS, the panel shows copyable `winget` / `brew` commands (on Linux, install Tailscale with `curl -fsSL https://tailscale.com/install.sh | sh`). The plugin never downloads binaries automatically.

If you already own a domain, run a VPS, or prefer manual setup, choose any guide below:

| Option | Highlights | Guide |
| --- | --- | --- |
| **Tailscale (Recommended · One-click)** | No custom domain or VPS; `funnel` works with One-click public access (no phone app), `serve` stays strictly private to your tailnet | [Tailscale guide](docs/public-access-tailscale.en.md) |
| **Cloudflare Tunnel** | Use a domain on Cloudflare DNS, no VPS, automatic HTTPS | [Cloudflare Tunnel guide](docs/public-access-cloudflare.en.md) |
| **Caddy VPS** | Run Caddy on a VPS with automatic HTTPS (optionally over an `SSH -R` reverse tunnel), or deploy the bundled [`remote-server`](docs/self-host.en.md) | [Caddy VPS guide](docs/public-access-caddy.en.md) |
| **SakuraFrp** | Mainland China FRP option supporting custom domains | [SakuraFrp guide](docs/public-access-sakura.en.md) |

- **Unified QR entry**: With a fixed-domain HTTPS tunnel gateway or a self-hosted relay node configured, one QR code serves both LAN and public entries—defaulting to **LAN first** (switchable to **Public first** under **Network & Public → Route preference**).
- **Dual-route failover**: When you open DSH through the public entry on the same local network, the plugin tries to establish a direct WebRTC channel in the background. If the other route is available, it switches and reconnects automatically after a brief interruption, without another scan. When leaving the LAN, open the public URL shown in the panel.
- **Host fingerprint verification**: During first-time public pairing, both your phone and computer display the host fingerprint so you can verify you are connecting to your own machine.

Self-hosted relay quick start (`remote-server/`, requires Docker Engine 24+ with Compose v2 and open TCP ports `80`/`443`; supports `/hosts` multi-host switching when multiple computers share one node):

```sh
git clone https://github.com/winlin926/dsh-carry.git && cd dsh-carry/remote-server
cp .env.example .env   # set SITE_ADDRESS, PUBLIC_ORIGIN (https://...), and ACME_EMAIL
docker compose up -d --build
```

> **🔒 Security boundary: approve only devices you trust.**
>
> - A paired phone has privileges close to local access.
> - Public relay nodes and tunnel providers terminate TLS and can inspect forwarded traffic.
> - This plugin does not add end-to-end encryption on top of the relay, and the maintainers operate no public servers.
> - Only connect through nodes you host yourself or explicitly trust.

<details>
<summary><strong>FAQ: SSH tunnels &amp; remote Linux hosts</strong></summary>

- **Does it require or support SSH?** Phones connect via browser with no SSH app needed; if you prefer tunneling over a VPS, `ssh -R 127.0.0.1:43128:127.0.0.1:43128` with Caddy works out of the box ([Caddy VPS guide](docs/public-access-caddy.en.md)).
- **What if DSH runs on a remote Linux server?** Install `dsh-carry` directly on that server and pair from your phone.

</details>

More guides: [AI Setup Guide](docs/ai-setup.en.md) · [Self-hosting guide](docs/self-host.en.md) · [Public node protocol (Chinese)](docs/public-node.md) · [Plugin capabilities (Chinese)](docs/features.md) · [Verification guide (Chinese)](docs/verification.md) · [Release notes (Chinese)](docs/release-notes.md) · [Changelog](CHANGELOG.md)

## 📄 Credits and license

Thanks to [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) for the early implementation. MIT license; copyright notice in [LICENSE](LICENSE).
