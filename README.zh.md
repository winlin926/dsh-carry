<p align="center">
  <img src="assets/hero-zh.webp" alt="DSH Carry" />
</p>

<p align="center">
  <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> 开源远程控制插件，支持用 Android 客户端或手机浏览器查看对话、审批操作、切换工作区和预览文件。
</p>

<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="#android-客户端"><img src="https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white" height="20" alt="Android 8.0+" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文 &nbsp;|&nbsp;
  <strong><a href="#快速开始">快速开始</a> · <a href="#android-客户端">Android 客户端</a> · <a href="#外网访问">外网访问</a> · <a href="#文档">文档</a></strong>
</p>

<br />

![](assets/gallery-zh.webp)

- **切网自动重连**：离开 Wi-Fi 自动切换公网线路，保留当前对话、草稿和阅读位置；离线可查看已缓存对话并继续编辑。
- **浏览器与 Android 客户端**：手机浏览器扫码即可使用；[Android 客户端](#android-客户端)支持多台电脑管理、设备壁纸、后台提醒和缓存加速。
- **多种外网访问方式**：支持 Tailscale Funnel、Cloudflare 临时通道、自定义域名和自建中转服务器，不依赖第三方托管节点。
- **本地执行**：所有任务和文件操作仍在电脑本地运行，可随时关闭远程或撤销设备授权。

## 快速开始

1. 在电脑端 DSH 打开 **插件 → 添加插件**，安装 [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/) 并重启。
2. 手机和电脑连接同一 Wi-Fi，在侧栏打开 **远程控制 → 开启远程**。
3. 用手机相机或 [Android 客户端](#android-客户端)扫码，在电脑确认设备名后点 **允许**。

![](assets/carry-zh.png)

<details>
<summary>命令行安装（CLI / dsh web）</summary>

在运行 DSH 的电脑上执行（按需替换 `default`），完成后重启对应实例：

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

[兼容性](#兼容性) · [远程 Linux / SSH](docs/remote-linux.md) · [AI 安装指南](docs/ai-setup.md)

</details>

## Android 客户端

支持 Android 8.0 及以上（`arm64-v8a`）。在电脑端点 **获取 App** 扫码安装，或从 [GitHub Releases](https://github.com/winlin926/dsh-carry/releases) 下载 APK。

- **自动找回已配对的电脑**。局域网 IP 或端口变化后，App 可自动验证电脑并恢复连接，无需重新扫码。请同时更新插件和 App，允许使用局域网，并确保同一网络内可通过 UDP 43128 端口广播。
- **多设备管理**：支持网格和列表视图，每台电脑可单独设置设备壁纸，外观支持跟随系统或浅色/深色。
- **自动选路与控制面板**：并行检测局域网、公网和自建节点延迟并自动选路；控制面板支持切换电脑、电脑防休眠、手机常亮和后台通知。
- **离线缓存与清理**：离线可浏览最近对话和编辑草稿，支持按电脑单独清理缓存，保留配对和草稿。
- **应用内更新**：在 **设置 → 检查更新** 直接升级，保留已有配对和配置。

## 外网访问

在电脑端 **外网访问** 点击 **一键开启外网**（优先 Tailscale Funnel，其次 Cloudflare 临时通道），也可按需配置：

| 场景 | 方案 |
| --- | --- |
| 临时使用、免注册 | [Cloudflare 临时通道](docs/public-access-cloudflare.md)（重启后地址变化） |
| 长期固定地址 | [Tailscale Funnel](docs/public-access-tailscale.md) |
| 已有域名或内网穿透 | [自定义域名](docs/public-access-caddy.md)（支持 [SakuraFrp](docs/public-access-sakura.md) 和 [Cloudflare Tunnel](docs/public-access-cloudflare.md)） |
| 自建中转 | [自建服务器](docs/self-host.md)（支持 `/hosts` 多机切换） |

![](assets/connection-zh.svg)

> **安全与隐私**：配对设备拥有与本机相同的 DSH 操作权限，请仅批准自己的设备并使用可信的外网服务（隧道和中转无端到端加密）；使用统计默认关闭，开启后仅上报匿名计数，不收集 IP 或会话内容。

## 兼容性

| DeepSeek Harness | Node.js | Android 客户端 |
| --- | --- | --- |
| `>=0.4.0-rc.1 <0.5.0-0` | `^24.22.3` 或 `>=26.13.1` | `>=1.5.0` |

<details>
<summary>常见问题</summary>

- **扫码打不开**：确认电脑已开启远程；多网卡环境下可点二维码上方的网络入口切换网卡后重扫。
- **锁屏后断开**：在控制面板开启 **电脑防休眠**；合盖、退出 DSH 或关机仍会断开。
- **收不到提醒**：Android 需授予通知权限并开启 **后台通知**；iOS 请用 Safari 打开 HTTPS 地址并添加到主屏幕。
- **如何更新**：电脑端点 **远程控制** 旁的版本号检查更新；Android 在 **设置 → 检查更新** 升级。

</details>

## 文档

- [技术架构](docs/architecture.md) · [插件能力](docs/features.md) · [节点协议](docs/public-node.md)
- [AI 安装指南](docs/ai-setup.md) · [远程 Linux / SSH](docs/remote-linux.md) · [自建服务器](docs/self-host.md)
- [更新日志](CHANGELOG.md) · [Releases](https://github.com/winlin926/dsh-carry/releases) · [Issues](https://github.com/winlin926/dsh-carry/issues)

相关工具：[mobile-review](https://github.com/winlin926/mobile-review) · 致谢 [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) · [MIT 许可证](LICENSE)
