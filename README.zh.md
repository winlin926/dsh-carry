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

仅需在电脑上安装插件，首次使用建议手机与电脑连接同一 Wi-Fi。

### 1. 安装插件

在 DSH 桌面版打开「插件 → 添加插件」，搜索 [`@winlin926/dsh-carry`](https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/) 安装并重启。

<details>
<summary>命令行安装（CLI / dsh web）</summary>

在运行 DSH 的电脑上执行（如有其他配置，替换 `default`）：

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

安装后重启对应实例。[版本要求](#兼容性) · [远程 Linux / SSH 服务器](docs/remote-linux.md)

</details>

也可直接把 [AI 快速上手指南](docs/ai-setup.md) 交给本地 AI 协助检查与安装。

### 2. 扫码配对

在电脑端 DSH 侧栏打开「远程控制 → 连接与设备」，点击 **开启连接**，显示「仅同一 Wi-Fi 可用」后，用同一局域网内的手机扫码。

- **手机浏览器**（iPhone / iPad / Android）：用系统相机扫码打开即可，无需安装 App。
- **[Android 客户端](#android-客户端)**：在 App 内点击「扫一扫」扫描配对码。

![](assets/carry-zh.png)

### 3. 电脑确认

在电脑端核对设备名并点击 **允许**，手机随即同步当前会话。

> 配对设备将拥有你的 DSH 操作权限，请仅批准本人设备，切勿外泄配对码或链接。

## 核心能力

- **实时跟进**：同步流式回复与工具执行，远程回答提问、审批下一步操作。
- **远程工作区**：在手机上直接浏览电脑目录、切换盘符、新建文件夹并新增工作区，无需操作电脑桌面弹窗。
- **文件预览**　HTML 作品可直接交互，XML 等文档在隔离环境中打开。网页可加载配套资源和公开 HTTPS 内容。若作品还需要其他本地文件，返回原会话查看清单，仅在信任作品时允许本次读取。
- **消息提醒**：等待审批、提问或任务完成时及时推送。[查看支持条件](#常见问题)
- **双端控制**：随时测速与切换线路偏好，独立控制「电脑防休眠」和「手机屏幕常亮」。

## 连接方式

所有工具调用与文件读写仍在电脑上的 DSH 中执行，使用期间请保持电脑在线且 DSH 运行。

![](assets/connection-zh.svg)

## Android 客户端

适合高频使用或多台电脑切换：支持多机管理、自动重连、后台通知与应用内更新。需 Android 8.0 及以上（`arm64-v8a`）。

1. 在电脑端「远程控制」面板点击 **获取 App**（支持 GitHub 或局域网下载），也可从 [GitHub Releases](https://github.com/winlin926/dsh-carry/releases) 获取 `.apk`。
2. 扫码下载请使用系统相机；安装后打开 App，扫描「连接与设备」中的配对码。
3. 在电脑端单独确认授权，不影响已配对的手机浏览器。

<details>
<summary>手势与常用操作</summary>

- 启动页水波与数字实时显示插件加载进度。
- 左右滑动展开或收起侧栏。横向滚动代码块和表格时可滑到边缘。长按正文可选字，消息操作放不下时点「更多操作」。
- 有多条线路时，在会话或电脑详情里都能更改偏好。线路暂时不可用时会保留选择。切换若可能中断上传或丢失草稿，请先保存，再点「改用公网」。
- 已配对多台电脑时，「后台消息通知」会显示当前接收哪台电脑的提醒。
- 对话主页两秒内连按两次返回，或在控制中心点「App 设置 / 切换电脑」，可随时切换外观与线路、清理缓存或切换电脑。

</details>

## 外网访问

建议出门前先用手机流量测试一次。在电脑端「外网访问」点击 **一键开启外网**（优先 Tailscale Funnel，其次 Cloudflare 临时通道），待「连接与设备」显示「外网入口」后用流量扫码。首次外网配对请核对两端主机指纹一致后再批准。

| 场景 | 方案 |
| --- | --- |
| 临时外出、免注册 | [Cloudflare 临时通道](docs/public-access-cloudflare.md)：依赖 `cloudflared`，重启后地址变化，关闭需重新配对。 |
| 长期稳定固定地址 | [Tailscale Funnel](docs/public-access-tailscale.md)：登录 Tailscale 并启用 Funnel。 |
| 已有域名或内网穿透 | [自定义域名](docs/public-access-caddy.md)，兼容 [SakuraFrp](docs/public-access-sakura.md) 与 [Cloudflare Tunnel](docs/public-access-cloudflare.md)。 |
| 自主掌控中转服务 | [部署自建服务器](docs/self-host.md)，支持 `/hosts` 多机切换（插件与服务端需 `1.1.0+`）。 |

外网开启后只显示一个统一二维码，锚点会自动附带局域网候选：同一 Wi-Fi 下手机端按实测速度自动走更快的线路，出门自动切回公网，无需来回切换二维码。电脑暂时无法验证外网时，可用手机流量试连，或点「使用局域网二维码」在同一 Wi-Fi 下配对；证书或指纹校验失败时，外网二维码会暂停显示，恢复后再用。

配置多条线路后，可在面板点击「检测延迟」对比速度：仅在至少两条线路真实测速成功时才标记「最快」，并按 <300 ms、300–999 ms、≥1000 ms 分层提示延迟。手机浏览器会静默缓存已认证首页壳并在版本化脚本未命中缓存时与 WebRTC 直连竞速，同一局域网下自动加速。删除当前或最后一个公网配置会切回局域网，连接开关保持原状态。若旧配置卡在「配置域名」，可点「仅使用局域网」。

Android 切换地址前会核对电脑身份和授权。公网登录凭据不会复制到 HTTP，已单独配对的局域网地址仍可用。临时故障可重试，也可按返回键回到电脑列表。只有明确收到撤销通知时，才会暂停该地址的自动连接，电脑资料保留。

## 安全与隐私

- **权限隔离**：代理设置、外网域名管理与撤销其他设备仅限电脑端操作。
- **随时撤销**：设备遗失或停用时，在电脑端「连接与设备」一键撤销；临时通道关闭即失效，长期授权保留。
- **外网信任**：外网通道与自建中转不提供端到端加密，也无官方公共节点，请仅使用自建或信任的服务。
- **使用统计**：默认关闭。首次打开电脑端面板时会弹出一次轻量授权框：选择「好的」后永久记住且不再打扰（含版本更新）；选择「暂不」则暂不上报，若 7 天内有版本更新则在更新后首次打开面板时再次询问，否则满 7 天后再询问一次。允许后仅发送日期、客户端类型与每日随机码用于按天去重，不保存 IP、配对信息或会话内容；如需重选，删除配置目录下的 `usage.json` 即可。

## 兼容性

当前构建支持的版本

| DeepSeek Harness | Node.js |
| --- | --- |
| 0.2.2-rc.1 及以上（0.2.x） | `>=24.9.0` |
| 0.3.x（含 0.3.0 RC） | `^24.22.3` 或 `>=26.13.1` |
| 0.4.0-alpha.1、0.4.0-rc.1 | `^24.22.3` 或 `>=26.13.1` |

## 常见问题

**扫码后打不开？**  
确认电脑已开启连接且与手机在同一局域网。多网卡环境下，点击二维码上方的「仅同一 Wi-Fi 可用」切换可达网卡后重新扫码。

**电脑锁屏后还能连吗？**  
可以。开启「电脑防休眠」可避免空闲休眠（合盖仍可能休眠）；关机或退出 DSH 后会断开。

**锁屏后如何收到提醒？**  
Android 客户端需授予通知权限并开启「后台消息通知」；iPhone / iPad 请用 Safari 打开 HTTPS 入口添加到主屏幕后开启通知；其他浏览器视系统推送支持情况而定，不支持时提供前台提醒。

**如何更新？**  
在电脑上点击「远程控制」标题旁的版本号检查插件更新。仅当面板显示「重启 DSH 后生效」时才需要重启。Android 客户端在 App 设置中单独更新。若使用局域网下载，先由电脑准备安装包，手机开始接收后再显示下载进度。

## 文档与反馈

- [技术架构](docs/architecture.md) · [插件能力与宿主接口](docs/features.md) · [节点协议](docs/public-node.md)
- [AI 快速上手](docs/ai-setup.md) · [远程 Linux / SSH 服务器](docs/remote-linux.md) · [自建服务器部署与升级](docs/self-host.md)
- [更新日志](CHANGELOG.md) · [发行版本](https://github.com/winlin926/dsh-carry/releases) · [问题反馈](https://github.com/winlin926/dsh-carry/issues)

反馈问题请附上 DSH 与插件版本、手机系统、连接方式及复现步骤，截图注意遮挡二维码、配对链接与令牌。

相关工具：[mobile-review](https://github.com/winlin926/mobile-review)（手机真机预览本地页面并点选批注给编码助手）。

## 致谢与许可

感谢 [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) 的早期实现。本项目基于 [MIT 许可证](LICENSE) 开源。
