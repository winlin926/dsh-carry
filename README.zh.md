<p align="center">
  <img src="assets/hero-zh.webp" alt="DSH Carry" />
</p>

<p align="center">
  <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a>（DSH）开源远程控制插件，用 Android 客户端或手机浏览器随时继续会话、审批操作与预览文件。
</p>

<p align="center">
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="#android-客户端"><img src="https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white" height="20" alt="Android 8.0+" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文 &nbsp;|&nbsp; <strong><a href="#快速开始">快速开始</a> · <a href="#android-客户端">Android 客户端</a> · <a href="#外网访问">外网访问</a> · <a href="docs/architecture.md">技术架构</a></strong>
</p>

## 界面一览

![](assets/gallery-zh.webp)

## 快速开始

1. 在电脑端 DSH 打开「插件 → 添加插件」，安装 [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/) 并重启。
2. 手机和电脑连接同一 Wi-Fi。在 DSH 侧栏打开「远程控制 → 连接与设备」，点击「开启远程」。看到「仅同一 Wi-Fi 可用」后，用系统相机扫码打开浏览器，或在 [Android 客户端](#android-客户端)点「添加设备 → 扫码添加」。
3. 在电脑核对设备名并点击「允许」。配对设备可操作你的 DSH，请只批准自己的设备，妥善保管二维码和链接。

电脑面板上的「等待手机扫码」显示为陶土橙。设备上线后，状态标识变为绿色并显示在线设备数。

只在电脑上使用 DSH 时，点「关闭远程」可断开手机、停止监听远程端口并暂停推送。重启 DSH 后仍保持关闭。再次开启可沿用长期配对，Cloudflare 临时隧道需要重新扫码。

![](assets/carry-zh.png)

<details>
<summary>命令行安装（CLI / dsh web）</summary>

在运行 DSH 的电脑上执行，按需替换配置名 `default`，然后重启对应实例。

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

[兼容性](#兼容性) · [远程 Linux / SSH](docs/remote-linux.md) · [AI 安装指南](docs/ai-setup.md)

</details>

## 在手机上工作

手机可以跟进流式回复、审批工具调用、切换工作区和预览文件。HTML 预览可加载配套文件和公开 HTTPS 资源。若页面申请读取其他本地文件，请回到会话核对清单，只授权可信作品。

任务和文件读写仍在电脑上执行，请保持电脑在线并运行 DSH。

![](assets/connection-zh.svg)

## Android 客户端

支持 Android 8.0 及以上（`arm64-v8a`），可管理多台电脑、自动重连和接收后台提醒。

在电脑端点「获取 App」，用系统相机扫码下载，或从 [GitHub Releases](https://github.com/winlin926/dsh-carry/releases) 获取 APK。安装后用 App 扫配对码，在电脑单独批准，已有浏览器配对会保留。

在「设备」页点电脑图片进入聊天。只有一台电脑时，默认显示居中大卡片，点右上角的布局图标可切换到紧凑横排。有多台电脑时，点「其他设备」右侧的图标切换列表和网格。App 会记住你的选择。

每台电脑都可以单独设置「设备壁纸」。设备页只在主卡显示壁纸，切换电脑后随之更换。点主卡的「设备详情」或其他电脑旁的「…」，选择内置壁纸或相册照片，再选波纹颜色。照片可拖动、双指缩放，或选「完整」保留全图。点「完成」后只保存在这台手机上，不改变电脑桌面。

点「添加设备」可以扫码、粘贴配对链接或手动输入地址。手动输入的地址会在工作区打开后保存，连接失败时不会更改最近使用的电脑。上滑长列表时，按钮会收成「＋」，下滑或停留片刻即可展开。点添加页右上角的问号查看配对指南。

点「设备」页右上角的齿轮打开「设置」。在「外观」中点选「跟随系统」「浅色」或「深色」，蓝色波纹标记当前选项。这里也可以管理启动时自动连接和后台消息通知。每台电脑的连接方式和线路延迟在「设备详情」中查看。

在对话主页两秒内连按两次返回键，回到「设备」页。正常离开后 20 分钟内重进同一台电脑时，App 会尝试复用原页面。冷启动时，App 会先以加密末帧衔接上次对话，免等待直接打开已缓存的 HTTPS 入口，并尝试恢复原对话、纯文本草稿和阅读位置。离开前请先等上传完成。

每台电脑默认自动选路。离开 Wi-Fi 后，App 会并行检查允许的公网入口。App 和电脑插件都支持后台切换时，原页面保持打开，正常切网在后台静默续接，不弹出提示横幅；若重连耗时较长，顶栏标题会在原位平滑切换为连接状态，恢复后自动淡出，点按可重试或按需展开连接选项（如切至公网继续）。回到 Wi-Fi 后，App 会重新比较线路。旧版换地址时可能需要重新加载，App 会尝试恢复原对话和纯文本草稿。

离线时仍可浏览最近缓存的对话或继续编辑已打开的草稿，恢复连接后自动续接并同步最新回复。

在「设置 → 存储空间」中，点电脑名称可单独清理它的网页资源、离线对话和预览画面。点分类可预选这一项，点「清除缓存」可一次处理全部电脑。多台电脑共用的地址和无法归属的旧地址会归入「共享缓存」，清理单台电脑时会保留这部分数据。清理只影响手机上的缓存，保留电脑上的对话、配对、登录状态、草稿和待上传文件。部分文件读取失败时，页面会标明统计不完整，可点「重试」重新统计。

在手机浏览器或 App 打开「远程控制」，顶部显示电脑、当前线路和延迟。点「连接方式与测速」查看各条线路的检测结果。延迟低于 100 ms 显示绿色，100–300 ms 显示橙色，高于 300 ms 显示红色。展开「更多」可修改手机名称、复制诊断摘要、查看插件版本或解除配对。

面板上的快捷开关可控制电脑防休眠、通知和手机常亮。「电脑防休眠」开关会立即响应，里面的圆点表示正在等待电脑确认。此时关闭再打开面板，仍能看到保存进度。如果保存失败，开关会恢复原值。

在 App 的「远程控制」面板点右上角「返回设备」，可直接回到「设备」页。想快速切换电脑，点电脑名称即可打开底部的切换面板。点当前设备、下滑收起或按返回键，都会回到原面板。

打开「连接方式」或点「重新检测」，App 会并行检测这台电脑允许的局域网、公网和自建节点入口，同时测量已建立的直连。结果逐条显示，「当前」标记正在使用的线路。选择「仅使用局域网」或「仅使用公网」后，检测也遵守该限制。旧版的优先设置升级为自动选路。无法连接时，可在「设备详情」中修改连接方式。

通过公网 HTTPS 配对后，支持此功能的电脑会向 App 单独签发局域网授权。授权准备完成后，即使公网入口暂时离线，也能尝试从同一局域网进入。明文 HTTP 只适合可信网络。普通浏览器可比较当前入口与可用的 WebRTC 直连，只能限定已打开的入口，设置仅保存在这个浏览器中。

## 外网访问

在电脑端「外网访问」点击「一键开启外网」，优先使用 Tailscale Funnel，其次为 Cloudflare 临时通道。看到「自动选路」后，建议出门前用手机流量扫码，核对两端安全指纹再批准。

| 场景 | 方案 |
| --- | --- |
| 临时外出、免注册 | [Cloudflare 临时通道](docs/public-access-cloudflare.md)：依赖 `cloudflared`，重启后地址变化，关闭需重新配对。 |
| 长期稳定固定地址 | [Tailscale Funnel](docs/public-access-tailscale.md)：登录 Tailscale 并启用 Funnel。 |
| 已有域名或内网穿透 | [自定义域名](docs/public-access-caddy.md)，兼容 [SakuraFrp](docs/public-access-sakura.md) 与 [Cloudflare Tunnel](docs/public-access-cloudflare.md)。 |
| 自主掌控中转服务 | [部署自建服务器](docs/self-host.md)，支持 `/hosts` 多机切换（插件与服务端需 `1.1.0+`）。 |

App 和浏览器共用一个二维码。自定义域名或隧道下，App 并行探测公网和局域网，浏览器先打开 HTTPS 入口。自建服务器配对需先连到服务器。配对后可自动选路，切网无需重扫。证书或指纹不符时，该公网入口会停用。

同一地址可复用版本化资源，支持的 HTTPS 页面可立即打开缓存界面与最近对话并在后台同步实时状态，实时操作与授权仍由电脑确认。[查看选路和缓存机制](docs/architecture.md)

## 安全与隐私

- 在电脑端「连接与设备」撤销遗失设备。代理、域名和其他设备的授权只能在电脑上管理。公网凭据不会复制到 HTTP。
- 公网隧道与自建中转均无端到端加密。Carry 不提供公共节点，请只用可信服务。
- 使用统计默认关闭。选「好的」后不再询问，选「暂不」后在更新或满 7 天时再次询问。仅发送日期、客户端类型和每日随机码，不保存 IP、配对信息或会话内容。删除配置目录的 `usage.json` 可重选。

## 兼容性

| DeepSeek Harness | Node.js |
| --- | --- |
| `>=0.4.0-rc.1 <0.5.0-0` | `^24.22.3` 或 `>=26.13.1` |

DSH Carry v1.5.0 适配 DSH `0.4.x` 系列（从 `0.4.0-rc.1` 起至 `0.5.0` 之前），要求 Android 客户端为 v1.5.0 或更高正式版。如果所选电脑要求更新 App，可点「立即更新」或「切换设备」。通过自建中继连接时也能直接升级，无需清除网页缓存或重新配对。登录状态、草稿和配置会保留。

## 常见问题

- **扫码打不开**　确认已开启远程。多网卡电脑可点二维码上方的「仅同一 Wi-Fi 可用」切换网卡后重扫。
- **锁屏后断开**　开启「电脑防休眠」。合盖仍可能休眠，退出 DSH 或关机会断开连接。
- **收不到提醒**　Android 需允许通知并在「远程控制」中开启「后台通知」。iPhone / iPad 用 Safari 打开 HTTPS 入口，添加到主屏幕后开启通知。其他浏览器不支持推送时仅前台提醒。
- **如何更新**　在电脑端点「远程控制」旁的版本号检查更新，按面板提示决定是否重启。Android 的可选更新显示在「远程控制」面板，也可在「设置 → 检查更新」中查看。

## 文档与反馈

- [技术架构](docs/architecture.md) · [插件能力与宿主接口](docs/features.md) · [节点协议](docs/public-node.md)
- [AI 快速上手](docs/ai-setup.md) · [远程 Linux / SSH 服务器](docs/remote-linux.md) · [自建服务器部署与升级](docs/self-host.md)
- [更新日志](CHANGELOG.md) · [发行版本](https://github.com/winlin926/dsh-carry/releases) · [问题反馈](https://github.com/winlin926/dsh-carry/issues)

反馈问题请附上 DSH 与插件版本、手机系统、连接方式及复现步骤，截图注意遮挡二维码、配对链接与令牌。

相关工具：[mobile-review](https://github.com/winlin926/mobile-review)（手机真机预览本地页面并点选批注给编码助手）。

## 致谢与许可

感谢 [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) 的早期实现。本项目基于 [MIT 许可证](LICENSE) 开源。
