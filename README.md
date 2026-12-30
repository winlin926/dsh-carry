<p align="center">
  <img src="assets/hero-en.webp" alt="DSH Carry" />
</p>

<p align="center">
  An open-source remote control plugin for <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a>. Use your phone’s browser or the Android app to pick up conversations you started on your computer, approve tool calls, switch workspaces, and preview files.
</p>

<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="#android-app"><img src="https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white" height="20" alt="Android 8.0+" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>

<p align="center">
  English · <a href="README.zh.md">简体中文</a> &nbsp;|&nbsp;
  <strong><a href="#quick-start">Quick start</a> · <a href="#android-app">Android app</a> · <a href="#remote-access">Remote access</a> · <a href="#documentation">Docs</a></strong>
</p>

<br />

![](assets/gallery-en.webp)

- **Automatic reconnection**: Once you’ve set up remote access, you can keep chatting when you leave Wi-Fi without losing your draft or your place in the conversation.
- **Browser and Android app**: Scan from any mobile browser with no setup, or install the [Android app](#android-app) for multi-computer management, per-device wallpapers, background alerts, and cached startup.
- **Flexible remote access**: Supports Tailscale Funnel, Cloudflare Quick Tunnel, custom domains, and self-hosted relays, with no third-party hosted relay required.
- **Runs locally**: All tasks and file operations stay on your computer. Turn off remote control or revoke paired devices at any time.

## Quick start

1. In DSH on your computer, open **Plugins → Add Plugin**, install [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/), and restart.
2. Connect both devices to the same Wi-Fi, then open **Remote Control → Enable remote control** in the sidebar.
3. Scan the QR code with your phone camera or the [Android app](#android-app), verify the device name on your computer, and click **Allow**.

![](assets/carry-en.png)

<details>
<summary>CLI / dsh web installation</summary>

Run on the machine running DSH (replace `default` with your profile name if needed), then restart that instance:

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

[Compatibility](#compatibility) · [Remote Linux / SSH](docs/remote-linux.en.md) · [AI setup guide](docs/ai-setup.en.md)

</details>

## Android app

Requires Android 8.0+ (`arm64-v8a`). Click **Get the App** on your computer to scan the download code, or download the APK from [GitHub Releases](https://github.com/winlin926/dsh-carry/releases).

- **Multi-computer management**: View your computers in a grid or a list and set a wallpaper for each one.
- **Automatic routing**: Let the app choose a route based on network conditions or switch manually.
- **Control panel**: Switch computers, keep your computer awake, keep your phone’s screen on, and manage background alerts.
- **Offline cache**: Read recent conversations and edit drafts offline. Clear the cache for each computer separately.
- **In-app updates**: Update directly from **Settings → Check for updates**.

## Remote access

Click **Enable remote access** under **Remote Access** on your computer (tries Tailscale Funnel first, then Cloudflare Quick Tunnel), or configure one of the options below:

| Use case | Option |
| --- | --- |
| Temporary, no account | [Cloudflare Quick Tunnel](docs/public-access-cloudflare.en.md) (URL resets on restart) |
| Stable fixed URL | [Tailscale Funnel](docs/public-access-tailscale.en.md) |
| Own domain or tunnel | [Custom domain](docs/public-access-caddy.en.md) (works with [SakuraFrp](docs/public-access-sakura.en.md) and [Cloudflare Tunnel](docs/public-access-cloudflare.en.md)) |
| Self-managed relay | [Self-hosted server](docs/self-host.en.md) with `/hosts` multi-host switching |

![](assets/connection-en.svg)

> **Security & privacy:** Paired devices share your DSH permissions. Approve only your own devices and use trusted remote services (tunnels and relays are not end-to-end encrypted); usage statistics are off by default and never collect IPs or conversations.

## Compatibility

| DeepSeek Harness | Node.js | Android app |
| --- | --- | --- |
| `>=0.4.0-rc.1 <0.5.0-0` | `^24.22.3` or `>=26.13.1` | `>=1.5.0` |

<details>
<summary>FAQ</summary>

- **QR code won't open?** Make sure remote control is enabled. On multi-NIC machines, click the network pill above the QR code to switch adapters and scan again.
- **Disconnected when the screen locks?** Enable **Keep computer awake** in Remote Control. Closing a laptop lid, quitting DSH, or shutting down will still disconnect.
- **Not receiving alerts?** Allow notifications on Android and turn on **Background alerts**. On iOS, open the HTTPS URL in Safari and add it to the Home Screen.
- **How do I update?** Click the version badge next to **Remote Control** on your computer, or open **Settings → Check for updates** in the Android app.

</details>

## Documentation

- [Architecture](docs/architecture.en.md) · [Capabilities (ZH)](docs/features.md) · [Node protocol (ZH)](docs/public-node.md)
- [AI setup](docs/ai-setup.en.md) · [Remote Linux / SSH](docs/remote-linux.en.md) · [Self-hosting](docs/self-host.en.md)
- [Changelog](CHANGELOG.md) · [Releases](https://github.com/winlin926/dsh-carry/releases) · [Issues](https://github.com/winlin926/dsh-carry/issues)

Related: [mobile-review](https://github.com/winlin926/mobile-review) · Thanks to [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) · [MIT License](LICENSE)
