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

1. On your computer, open **Plugins → Add Plugin** in DSH, install [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/), and restart DSH.
2. Connect both devices to the same Wi-Fi. Open **Remote Control → Connection & Devices** and click **Enable remote control**. When **Same Wi-Fi only** appears, scan with your phone camera to open a browser, or tap **Add device → Scan to add** in the [Android app](#android-app).
3. Check the device name on the computer and click **Allow**. A paired device shares your DSH permissions. Approve only your own devices and keep pairing codes and links private.

The desktop panel shows **Ready to scan** in terracotta orange. When a device connects, the badge turns green and shows how many devices are online.

When working only on the computer, select **Turn off remote control** to disconnect phones, close the remote port and pause push notifications. Remote control stays off after DSH restarts. Existing pairings still work when you turn it back on, except for temporary Cloudflare tunnels, which require a new scan.

![](assets/carry-en.png)

<details>
<summary>CLI / dsh web installation</summary>

Run this on the computer running DSH. Replace `default` with your profile name if needed, then restart that instance.

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

[Compatibility](#compatibility) · [Remote Linux / SSH](docs/remote-linux.en.md) · [AI setup guide](docs/ai-setup.en.md)

</details>

## Working from your phone

Follow streaming replies, approve tool calls, switch workspaces, and preview files. HTML previews can load companion files and public HTTPS resources. If a page requests additional local files, review the list in chat and grant access only to pages you trust.

Tasks and file operations run on the computer. Keep it online with DSH running.

![](assets/connection-en.svg)

## Android app

Android 8.0+ (`arm64-v8a`) supports saved computers, automatic reconnection, and background alerts.

Click **Get the App** on the computer and scan the download code with your camera, or get the APK from [GitHub Releases](https://github.com/winlin926/dsh-carry/releases). Scan the pairing code inside the app and approve it separately. Existing browser pairings stay active.

On **Devices**, tap the computer image to open chat. A single computer appears on a large centered card by default. Tap the layout icon at the top right for a compact card. With multiple computers, use the icon beside **Other devices** to switch between list and grid views. The app remembers your choice.

Give each computer its own **Device wallpaper**. Only the main card shows a wallpaper, which changes when you switch computers. Open **Device details** on the main card or tap **…** beside another computer. Choose a built-in scene or a photo and select a ripple color. Drag and pinch to frame a photo, or choose **Fit** to show it in full. Tap **Done** to save on this phone only. Your computer’s desktop stays unchanged.

Tap **Add device** to scan a code, paste a pairing link or enter an address. The app saves a manually entered address when the workspace opens. A failed connection leaves your last used computer unchanged. The button shrinks to **+** when you swipe up through a long list and expands when you swipe down or pause. Tap the question mark at the top of **Add device** for the pairing guide.

Tap the gear on **Devices** to open **Settings**. Under **Appearance**, choose **System**, **Light** or **Dark**. A blue wave marks the selected option. You can also manage auto-connect and background alerts. Open **Device details** to see each computer’s connection mode and route latency.

Press Back twice within two seconds on the main chat screen to return to **Devices**. Reopen the same computer within 20 minutes after a normal exit to reuse the live page when available. On a cold start, the app bridges back into your last chat with an encrypted last-frame preview, opens cached HTTPS entries immediately without waiting for network checks, and restores your conversation, plain-text draft, and reading position. Let uploads finish before leaving.

Each computer defaults to **Automatic**. When you leave Wi-Fi, the app checks allowed public routes in parallel. If both the app and computer plugin support background switching, your page stays open and reconnects silently in the background without banners or popups; if reconnection takes longer, the top-bar title smoothly cross-fades in place to a connection status and fades back once connected—tap it to retry or open connection options such as switching to public access. The app compares routes again when Wi-Fi returns. Older versions may reload the page and try to restore your conversation and plain-text draft.

You can keep reading recent cached chats or editing an open chat while offline, and seamlessly catch up or send once the connection returns.

In **Settings → Storage usage**, tap a computer to clear its web resources, offline chats or previews. Tap a category to preselect it, or **Clear cache** to manage all computers together. **Shared cache** includes data from addresses used by multiple computers and old addresses that can no longer be matched. Clearing one computer leaves this shared data intact. Clearing local copies preserves chats on the computer, pairings, sign-in, drafts and pending uploads. If some files are unreadable, the app shows the size it could measure and offers a retry.

Open **Remote Control** in the mobile browser or app to see your computer, active route and latency. Tap **Mode & latency** to check individual routes. Latency is green below 100 ms, amber from 100 to 300 ms and red above 300 ms. Under **More**, you can rename your phone, copy diagnostics, check the plugin version or unpair.

Use the quick controls to keep your computer awake, manage notifications or keep your phone screen on. **Keep computer awake** responds immediately. A dot inside the switch means the computer has yet to confirm the change. The dot stays visible if you reopen the panel while it's saving. If the change fails, the switch returns to its previous state.

In the app, tap **Devices** at the top right of **Remote Control** to return to the Devices screen. To switch computers, tap the computer name. Tap the current device, swipe down or press Back to return to the same panel.

In the app, open **Connection mode** or tap **Check again** to measure allowed LAN, public and relay entries in parallel with any established direct connection. Results appear as they arrive. **Active** marks the route in use. Checks respect **LAN only** and **Public only**. Older preferences migrate to Automatic. If a mode is unavailable, change it in **Device details**.

After public HTTPS pairing, compatible computers issue the app separate LAN access. Once prepared, the app can try the LAN even if the public entry goes offline. Use plain HTTP only on trusted networks. Browsers can compare the current entry with an available WebRTC connection. Restrictions apply to the open entry and are saved locally.

## Remote access

Click **Enable remote access** on the computer. Carry tries Tailscale Funnel first, then Cloudflare Quick Tunnel. When **Connection & Devices** shows **Automatic**, scan over cellular data and match the security fingerprints before approving.

| Need | Option |
| --- | --- |
| Temporary, no account | [Cloudflare Quick Tunnel](docs/public-access-cloudflare.en.md) — uses `cloudflared`; URL resets on restart and requires re-pairing when closed. |
| Stable fixed URL | [Tailscale Funnel](docs/public-access-tailscale.en.md) — sign in to Tailscale and enable Funnel. |
| Your own domain | [Custom domain](docs/public-access-caddy.en.md), compatible with [SakuraFrp](docs/public-access-sakura.en.md) and [Cloudflare Tunnel](docs/public-access-cloudflare.en.md). |
| Self-managed relay | [Self-hosted server](docs/self-host.en.md) with `/hosts` multi-host switching (requires `1.1.0+` on both sides). |

The app and browser use the same QR code. With a domain or tunnel, the app checks public and LAN addresses in parallel. Browsers open the HTTPS address first. Self-hosted pairing starts at the relay. After pairing, you can switch networks without scanning again. A certificate or fingerprint mismatch disables the affected public entry.

Carry reuses versioned files at the same address. Supported HTTPS pages can open the cached interface and recent chats immediately while syncing live state in the background; the computer still verifies access for live actions. [Routing and caching](docs/architecture.en.md)

## Security & privacy

- Revoke lost devices in **Connection & Devices**. Only the computer can manage proxies, domains, and other devices. Public credentials stay off HTTP.
- Public tunnels and self-hosted relays do not provide end-to-end encryption. Carry operates no public relays. Use services you trust.
- Usage statistics are off by default. **Sure** saves consent permanently. **Not now** defers the prompt until an update or seven days have passed. Opting in sends only the date, client type, and a daily random code. No IPs, pairing data, or conversations are stored. Delete `usage.json` in the profile directory to reset your choice.

## Compatibility

| DeepSeek Harness | Node.js |
| --- | --- |
| `>=0.4.0-rc.1 <0.5.0-0` | `^24.22.3` or `>=26.13.1` |

DSH Carry v1.5.0 supports DSH `0.4.x` starting from `0.4.0-rc.1` (below `0.5.0`) and requires Android app v1.5.0 or newer. If the selected computer requires a newer app, tap **Update now** or **Switch device**. You can update in place without clearing the web cache or pairing again, including through a self-hosted relay. Your sign-in state, drafts, and settings are preserved.

## Common questions

- **Pairing link won’t open?** Check that remote control is enabled. On computers with multiple adapters, click **Same Wi-Fi only** above the code and switch adapters before rescanning.
- **Disconnected after locking the screen?** Enable **Keep computer awake**. Closing a laptop lid may still put it to sleep. Closing DSH or shutting down disconnects access.
- **Missing alerts?** Allow Android notifications and turn on **Background alerts** in **Remote Control**. On iPhone or iPad, open the HTTPS address in Safari, add it to the Home Screen, and enable notifications. Browsers without push support show foreground alerts only.
- **How do I update?** On your computer, click the version beside **Remote Control** and restart DSH only if prompted. Optional Android updates appear in **Remote Control**. You can also open **Settings → Check for updates** in the app.

## Documentation & feedback

- [Architecture](docs/architecture.en.md) · [Capabilities (ZH)](docs/features.md) · [Node protocol (ZH)](docs/public-node.md)
- [AI setup](docs/ai-setup.en.md) · [Remote Linux / SSH server](docs/remote-linux.en.md) · [Self-hosting & upgrades](docs/self-host.en.md)
- [Changelog (ZH)](CHANGELOG.md) · [Releases](https://github.com/winlin926/dsh-carry/releases) · [Issues](https://github.com/winlin926/dsh-carry/issues)

When reporting issues, include DSH and plugin versions, mobile OS, connection method, and steps to reproduce. Redact QR codes, pairing links, and tokens.

Related tool: [mobile-review](https://github.com/winlin926/mobile-review) — preview local web pages on a real phone and send annotated feedback to your coding assistant.

## Credits & license

Thanks to [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) for the early implementation. Licensed under [MIT](LICENSE).
