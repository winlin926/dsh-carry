![DSH Carry — Leave your desk. Stay connected.](assets/hero-en.jpg)

<p align="center">
  <a href="README.md">简体中文</a> · English
</p>

**DSH Carry** is an open-source plugin that connects your phone to [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) running on your computer. Use the Android app or a mobile browser to continue a conversation, approve tool calls, and review files in the official DSH web interface.

<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>
<p align="center">
  <strong><a href="#quick-start">Quick start</a> · <a href="#android-app">Android app</a> · <a href="#remote-access">Remote access</a> · <a href="docs/architecture.en.md">Architecture</a></strong>
</p>

## App preview

![Three Android screens showing launch progress, saved computers, and answering a question from DSH](assets/gallery-en.jpg)

[Launch](assets/app-launch.jpg) · [Computers](assets/app-hosts.jpg) · [Questions](assets/app-question.jpg)

## Quick start

For your first connection, put your phone and computer on the same Wi-Fi network. **Only the computer needs the plugin.** You can use your phone’s browser without setting up a domain or a server.

### 1. Install the plugin on your computer

In the DSH desktop app, open **Plugins → Add Plugin**, search for [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/), and install it. Restart DSH.

<details>
<summary>Install with the DSH CLI or dsh web</summary>

Run this command on the computer running DSH. Replace `default` with your profile name, such as `web`, if needed.

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

Restart the corresponding DSH instance. [Check version requirements](#compatibility)

</details>

You can also give the [AI setup guide](docs/ai-setup.en.md) to your local AI assistant. It will check your environment and ask before installing anything.

### 2. Scan the pairing code with your phone

In the DSH sidebar on your computer, open **Remote Control → Connection & Devices** and click **Enable**. When **Same Wi-Fi** appears above the QR code, choose how to connect.

| On your phone | How to connect |
| --- | --- |
| Browser on iPhone, iPad, or Android | Scan the pairing code with your camera or QR scanner and open the link in your browser. |
| [Android app](#android-app) | Open the installed app, tap **Scan to add**, and scan the pairing code on your computer. |

![The desktop panel shows a connected phone. The mobile control center shows the same computer, connection latency, and keep-awake settings.](assets/carry-en.png)

> Demo data. The code in the illustration cannot be scanned.

### 3. Approve the request on your computer

Check the phone’s name and click **Allow** (or **Allow connection** in the dialog) only if you just requested the connection. On your phone, open an existing DSH conversation. Once you see the latest reply and the message box, you can continue where you left off.

> A paired phone can use DSH with your permissions. Only approve devices you trust. Keep pairing codes and links private.

## What you can do on your phone

- **Follow a task.** Read streaming responses and tool results, answer questions, and approve or decline the next action.
- **Review the output.** Download workspace files or preview a generated HTML page directly on your phone.
- **Get alerts.** Turn on notifications for approvals, questions, and completed tasks. [Check notification requirements](#common-questions)
- **Manage the connection.** Check latency, switch route preferences, and control computer sleep and phone screen timeout separately from the mobile control center.

## How it works

**DSH runs on your computer. Your phone opens the same session.** DSH handles tool calls and workspace files on the computer, so keep it awake, connected to the network, and running DSH.

![The app or browser connects directly to DSH Carry on the same network. From another network it uses a tunnel or a self-hosted relay.](assets/connection-en.svg)

On the same local network, your phone can connect directly. To use cellular data or another Wi-Fi network, set up [remote access](#remote-access) first. Both routes work with the Android app and the browser.

## Android app

Use the app if you often switch computers or follow tasks on the go. It saves multiple computers, can automatically reconnect to the last one you used, and supports background alerts and in-app updates.

**Requirements** — Android 8.0 or later on a 64-bit ARM device (`arm64-v8a`).

1. Click **Get the App** in the desktop **Remote Control** panel. Choose GitHub or a local download when available. You can also download the `.apk` attached to a [GitHub Release](https://github.com/winlin926/dsh-carry/releases). If no APK is available yet, use the browser.
2. If downloading by QR code, scan the **download code** with your camera. Install the APK. Then return to **Connection & Devices** on the computer and scan the **pairing code** from inside the app.
3. Check the device name on your computer and approve the app separately even if you’ve already paired the browser on that phone. Your browser pairing stays valid.

<details>
<summary>Startup progress, Back gestures, and switching computers</summary>

- The wave shows loading progress. The numbers show how many plugins have initialized out of the total.
- Swipe left or right to move the sidebars. Back dismisses the keyboard, menus, and dialogs one layer at a time without losing your draft.
- Once a conversation has loaded, press Back twice within two seconds on the main chat screen to return to the computer list. You can also open **Hosts & Settings** in the mobile control center to switch computers or check for updates.

</details>

## Remote access

**Test over cellular data before leaving your desk.** On your computer, open **Remote Access** and click **Enable remote access**. Carry tries Tailscale Funnel first, then a temporary Cloudflare tunnel. Follow the panel’s instructions if a tool is missing.

Return to **Connection & Devices** and wait for **Public** to appear above the code. Turn off Wi-Fi on your phone and scan the code over cellular data. For the first remote pairing, compare the host fingerprints on both screens. Approve only if they match.

| What you need | Which option to use |
| --- | --- |
| Temporary access without an account | [Cloudflare Quick Tunnel](docs/public-access-cloudflare.en.md) requires `cloudflared`. The address changes on restart. Pair again after closing the tunnel. |
| A stable address for regular use | [Tailscale Funnel](docs/public-access-tailscale.en.md). Install Tailscale on your computer, sign in, and enable Funnel. |
| Your own domain or forwarding service | Set up a [custom domain with Caddy](docs/public-access-caddy.en.md), [SakuraFrp](docs/public-access-sakura.en.md), or [Cloudflare Tunnel](docs/public-access-cloudflare.en.md). |
| Control over your relay | [Deploy your own relay](docs/self-host.en.md) on a publicly reachable server. Use `/hosts` to switch between computers in a browser. |

If you configure several routes, compare their latency in **Remote Access**. For a self-hosted setup, use version 1.1.0 or later of both the plugin and `remote-server` for tunnel protocol v2.

## Security and privacy

- **Usage statistics.** Kept in local memory by default. If you opt in to **Allow sharing**, home page loads only send the date, client type, and a daily random code for deduplication; no IPs, pairing data, or conversations are stored, and you can switch back to **Local only** anytime.

- **Permissions.** A paired phone can access DSH conversations, run tools, and view files. Only the computer can change proxy settings, manage public domains, or revoke other devices.
- **Lost phone.** Revoke the device under **Connection & Devices** on your computer. Turning off the connection preserves saved authorizations, except those for temporary tunnels.
- **Trusting a relay.** A relay or tunnel operator may see forwarded requests and content. DSH Carry does not provide end-to-end encryption or operate public relays. Use services you run yourself or trust.

## Compatibility

DSH Carry 1.3.0 supports the versions below. If you use the CLI, check Node.js on the computer running DSH.

| DeepSeek Harness | Node.js |
| --- | --- |
| 0.2.x starting with 0.2.2-rc.1 | `>=24.9.0` |
| 0.3.x including the 0.3.0 release candidates | `^24.22.3` or `>=26.13.1` |
| 0.4.0-alpha.1 | `^24.22.3` or `>=26.13.1` |

## Common questions

**What if the pairing link won’t open?**

Check that the computer has connections enabled and both devices are on the same local network. The network must allow devices to reach one another. If the computer has several network adapters, click **Same Wi-Fi** above the code, choose an address reachable from the phone, and scan again.

**Can I lock my computer?**

Yes, as long as DSH keeps running and the computer stays online. **Keep computer awake** prevents idle sleep, but closing the lid may still put the computer to sleep. Shutting down or quitting DSH ends access.

**How can I get alerts with my phone locked?**

On Android, allow notifications and enable **Background alerts** in the app. On iPhone or iPad, open an HTTPS address in Safari, add it to the Home Screen, launch it there, and enable notifications. Background push in Android browsers depends on the browser and system push service. Foreground alerts remain available without background push.

**How do I update?**

Click the version beside **Remote Control** on the computer to check for plugin updates. Restart DSH after installation. Check for Android app updates separately from the computer list in the app.

## Documentation and feedback

- [Developer architecture](docs/architecture.en.md) · [Plugin capabilities (Chinese)](docs/features.md) · [Node protocol (Chinese)](docs/public-node.md)
- [AI setup](docs/ai-setup.en.md) · [Self-hosting and upgrades](docs/self-host.en.md)
- [Release notes](docs/release-notes.md) · [Changelog (Chinese)](CHANGELOG.md) · [Report an issue or suggest a feature](https://github.com/winlin926/dsh-carry/issues)

For connection issues, include the DSH and plugin versions, your mobile OS, the connection method, and steps to reproduce. Redact QR codes, pairing links, and tokens from screenshots.

Related tool · [mobile-review](https://github.com/winlin926/mobile-review) lets you preview a local development site on your phone and send annotated feedback to a coding assistant.

## Credits and license

Thanks to [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) for the early implementation. DSH Carry is available under the [MIT license](LICENSE).
