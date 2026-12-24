![DSH Carry · 离开电脑，对话继续。](assets/hero-zh.jpg)

<p align="center">
  简体中文 · <a href="README.en.md">English</a>
</p>

**DSH Carry** 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的开源远程控制插件。电脑上的任务继续运行，你可以用 App 或手机浏览器打开同一会话，回复提问、审批工具调用、查看生成的文件。

<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>
<p align="center">
  <strong><a href="#快速开始">快速开始</a> · <a href="#android-客户端">Android 客户端</a> · <a href="#外网访问">外网访问</a> · <a href="docs/architecture.md">技术架构</a></strong>
</p>

## 界面一览

![DSH Carry 的启动页、主机列表与 AI 提问界面](assets/gallery-zh.jpg)

[启动](assets/app-launch.jpg) · [我的电脑](assets/app-hosts.jpg) · [回答提问](assets/app-question.jpg)

## 快速开始

第一次使用，建议让手机和电脑连上同一个 Wi-Fi。**只需在电脑上安装插件**，手机可以直接用浏览器，无需域名或自建服务器。

### 1. 在电脑上安装插件

在 DSH 桌面版打开「插件」→「添加插件」，搜索 [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/) 并安装，然后重启 DSH。

<details>
<summary>使用 DSH CLI 或 dsh web 安装</summary>

在运行 DSH 的电脑上执行以下命令。若使用其他配置，请把 `default` 换成对应名称，例如 `web`。

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

安装后重启对应的 DSH 实例。[查看版本要求](#兼容性)

</details>

也可以把 [AI 快速上手指南](docs/ai-setup.md) 交给本地 AI，让它先检查环境，等你确认后再安装。

### 2. 用手机扫描配对码

在电脑端 DSH 侧栏打开「远程控制」→「连接与设备」，点击 **开启连接**。看到二维码上方显示「同一 Wi-Fi」后，选择一种方式连接。

| 手机端 | 怎么连接 |
| --- | --- |
| iPhone、iPad 或 Android 浏览器 | 用系统相机或扫码工具扫描配对码，在浏览器中打开链接。 |
| [Android 客户端](#android-客户端) | 安装后打开客户端，点击「扫码添加」，扫描电脑上的配对码。 |

![电脑端显示已连接的手机，手机端显示同一台电脑的线路、延迟和防休眠开关](assets/carry-zh.png)

> 图中为演示数据，请扫描自己电脑上显示的配对码。

### 3. 回到电脑确认

核对手机名称，确认是自己刚发起的请求后点击「允许」或弹窗中的「允许连接」。手机打开 DSH 后，选择电脑上已有的会话。能看到最近的回复和输入框，就可以继续对话了。

> 配对后的手机可以用你的权限操作 DSH。只批准自己信任的设备，不要把配对码或链接发给他人。

## 在手机上可以做什么

- **跟进任务**　查看实时回复和工具执行结果，回答 AI 的提问，决定是否允许下一步操作。
- **查看成果**　下载工作区文件，直接在手机上预览生成的 HTML 页面。
- **接收提醒**　开启通知，在等待审批、需要回复或长任务完成时收到提醒。[查看通知条件](#常见问题)
- **管理连接**　在手机控制中心查看延迟、切换线路偏好，分别控制「电脑防休眠」和「手机屏幕常亮」。

## 工作原理

**DSH 运行在电脑上，手机操作的是同一个会话。** 工具调用和工作区文件访问仍由电脑上的 DSH 处理。使用期间请保持电脑开机、联网且不休眠，并让 DSH 持续运行。

![手机通过同一局域网直连运行 DSH Carry 的电脑，外出时可改用外网通道或自建服务器](assets/connection-zh.svg)

同一局域网内，手机可以直接连接电脑。离开这个网络后，需要先配置[外网访问](#外网访问)。两种方式都可以使用 Android 客户端或浏览器。

## Android 客户端

经常在手机上处理任务，或需要切换多台电脑，可以使用 Android 客户端。它能保存多台主机，启动时可自动连接上次使用的电脑，并提供后台通知和应用内更新。

**安装要求**　Android 8.0 及以上，64 位 ARM 设备（`arm64-v8a`）。

1. 在电脑端「远程控制」面板点击 **获取 App**，选择 GitHub 直连或可用的局域网下载方式。也可以从 [GitHub Releases](https://github.com/winlin926/dsh-carry/releases) 下载发布附件中的 `.apk` 文件。若尚无安装包，可先用浏览器连接。
2. 如果选择扫码下载，请用系统相机扫描 **下载码**。安装完成后，回到电脑端「连接与设备」，用客户端扫描 **配对码**。
3. 在电脑端核对设备名并允许连接。即使浏览器已配对，客户端也需要单独授权。原浏览器可以继续使用。

<details>
<summary>启动进度、返回手势和切换电脑</summary>

- 启动页的浪花表示加载进度，数字表示已处理的插件数和总数。
- 左右滑动可展开或收起侧栏。系统返回键会逐层收起键盘、菜单和弹窗，并保留输入草稿。
- 在已加载的对话主界面，两秒内按两次返回键可回到主机列表。也可以在手机控制中心点击「主机与设置」切换电脑或检查更新。

</details>

## 外网访问

**出门前先用移动网络试一次。** 在电脑端「外网访问」点击 **一键开启外网**。插件优先使用可用的 Tailscale Funnel，否则尝试 Cloudflare 临时通道。如果缺少工具，按面板提示安装。

回到「连接与设备」，等二维码上方显示「外网入口」。关闭手机 Wi-Fi，用移动网络扫码。首次外网配对时，在手机和电脑上核对主机指纹，完全一致后再批准。

| 你的需求 | 选择与准备 |
| --- | --- |
| 临时外出，不想注册账号 | [Cloudflare 临时通道](docs/public-access-cloudflare.md)，需要 `cloudflared`，每次启动地址都会变化，关闭通道后需重新配对。 |
| 长期使用固定地址 | [Tailscale Funnel](docs/public-access-tailscale.md)，需要在电脑上安装并登录 Tailscale，启用 Funnel。 |
| 已有域名或转发服务 | 配置[自定义域名](docs/public-access-caddy.md)，也可使用 [SakuraFrp](docs/public-access-sakura.md) 或 [Cloudflare Tunnel](docs/public-access-cloudflare.md)。 |
| 自己管理转发服务 | 在可从公网访问的服务器上[部署自建服务器](docs/self-host.md)，配合 `/hosts` 在浏览器中切换多台电脑。 |

配置多条线路后，可在「外网访问」点击「检测延迟」比较线路。自建服务器用户请将插件和 `remote-server` 都升级到 1.1.0 或更高版本，以使用隧道协议 v2。

## 安全与隐私

- **使用统计**　默认仅在本机内存中统计。开启「允许共享」后，加载主页时仅发送日期、客户端类型和每日随机码用于按天去重，不保存 IP、配对信息或会话内容，随时可切回「仅本机」。

- **授权范围**　手机可以访问 DSH 会话、操作工具和查看文件。修改代理、管理外网域名和撤销其他设备授权等操作仅限电脑端。
- **撤销授权**　手机丢失或不再使用时，在电脑端「连接与设备」撤销对应设备。「关闭连接」会保留长期授权，临时通道的授权除外。
- **外网信任**　自建服务器或隧道运营者可能看到转发的请求和内容。DSH Carry 不提供端到端加密，也不运营公共转发节点。请只使用自己部署或信任的服务。

## 兼容性

DSH Carry 1.3.0 支持以下宿主版本。使用 CLI 时，请在运行 DSH 的电脑上检查 Node.js 版本。

| DeepSeek Harness | Node.js |
| --- | --- |
| 0.2.x（从 0.2.2-rc.1 起） | `>=24.9.0` |
| 0.3.x（含 0.3.0 的 RC 版本） | `^24.22.3` 或 `>=26.13.1` |
| 0.4.0-alpha.1 | `^24.22.3` 或 `>=26.13.1` |

## 常见问题

**扫码后打不开，先检查什么？**

确认电脑端已开启连接，手机和电脑在同一局域网，且网络允许设备互访。电脑有多个网卡时，点击二维码上方的「同一 Wi-Fi」，切换到手机能访问的网卡地址，再重新扫码。

**电脑锁屏后还能用吗？**

电脑锁屏时，只要 DSH 仍在运行且网络可用，就可以继续连接。开启「电脑防休眠」可以防止空闲休眠，但无法保证合盖后仍在线。电脑关机或 DSH 退出后无法连接。

**手机锁屏后如何收到提醒？**

Android 客户端需要授予通知权限并开启「后台消息通知」。iPhone 和 iPad 请用 Safari 打开 HTTPS 入口，添加到主屏幕，从主屏幕启动后开启通知。Android 浏览器的后台推送取决于浏览器和系统推送服务。不支持时可使用前台提醒。

**如何更新？**

点击电脑端「远程控制」标题旁的版本号检查插件更新，安装后重启 DSH。Android 客户端可在主机列表中检查更新。两者分别更新。

## 文档与反馈

- [技术架构](docs/architecture.md) · [插件能力与宿主接口](docs/features.md) · [节点协议](docs/public-node.md)
- [AI 快速上手](docs/ai-setup.md) · [自建服务器部署与升级](docs/self-host.md)
- [发布说明](docs/release-notes.md) · [更新日志](CHANGELOG.md) · [提交问题或建议](https://github.com/winlin926/dsh-carry/issues)

反馈连接问题时，请附上 DSH 和插件版本、手机系统、连接方式及复现步骤。截图请遮住二维码、配对链接和令牌。

相关工具 · [mobile-review](https://github.com/winlin926/mobile-review) 可在手机上预览本地开发页面，并将点选批注交给编码助手。

## 致谢与许可

感谢 [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) 的早期实现。DSH Carry 采用 [MIT 许可证](LICENSE)。
