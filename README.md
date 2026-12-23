<p align="center">
  <img src="assets/logo.png" width="96" height="96" alt="dsh-carry" />
</p>
<h1 align="center">dsh-carry</h1>
<p align="center"><strong>用 Android App 或手机浏览器，接着处理电脑上的 DSH 会话。</strong></p>
<p align="center">
  <a href="https://awesome-dsh-plugin.com/p/winlin926/dsh-carry/"><img src="https://img.shields.io/static/v1?label=DSH&message=Market&color=8B4A38" height="20" alt="DSH | Market" /></a>
  <a href="https://github.com/winlin926/dsh-carry/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/winlin926/dsh-carry/ci.yml?branch=main&label=build" height="20" alt="build" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/v/@winlin926/dsh-carry?label=npm" height="20" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@winlin926/dsh-carry"><img src="https://img.shields.io/npm/dm/@winlin926/dsh-carry?label=downloads" height="20" alt="downloads" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/package.json"><img src="https://img.shields.io/node/v/@winlin926/dsh-carry?label=node" height="20" alt="node" /></a>
  <a href="https://github.com/winlin926/dsh-carry/blob/main/LICENSE"><img src="https://img.shields.io/github/license/winlin926/dsh-carry?label=license" height="20" alt="license" /></a>
</p>
<p align="center">
  简体中文 · <a href="https://github.com/winlin926/dsh-carry/blob/main/README.en.md">English</a>
</p>

DSH Carry 让你离开工位后，仍能在手机上打开电脑的 DeepSeek Harness（DSH）官方 Web 界面。可以接着对话、审批工具调用、查看文件或预览 HTML。远程使用时，请保持电脑唤醒并让 DSH 持续运行。

- **Android App** · 保存多台电脑，自动连接常用主机，从屏幕两侧滑出侧栏。
- **手机浏览器** · iPhone、iPad 和 Android 均可直接扫码，也可以把页面添加到主屏幕。
- **一键开启外网 + 线路测速**：免域名、免服务器一键开通（优先 Tailscale 固定地址，自动兜底 Cloudflare 临时通道）；同时配了多条自定义域名（FRP / ZeroNews / cpolar / Caddy / DDNS）时支持并发测速、一键切到最快线路。
- **手机专属控制中心 & 双端防休眠**：手机端可随时切换局域网/公网优先、开启电脑防休眠与手机屏幕常亮（两端状态双向同步，不阻止息屏锁屏）、查看实时延迟，并接收待审批与长任务完成提醒。
- **双端指纹校验与权限隔离**：首次外网配对核对两端指纹；手机端提供防休眠、线路偏好、通知与屏幕等日常开关，只能管理本机设备；开启/关闭连接、改代理、改转发端口、管理域名与撤销其他设备等设置仍锁定在电脑端。

<p align="center">
  <img src="assets/desktop-connect.png" width="760" alt="电脑端远程控制面板「连接与设备」页签" />
</p>
<p align="center"><em>连接与设备 · 扫码配对与空态三步引导（图中二维码为演示数据）</em></p>

<p align="center">
  <img src="assets/desktop-public.png" width="760" alt="电脑端远程控制面板「外网访问」页签" />
</p>
<p align="center"><em>外网访问 · 检测线路延迟、管理自定义域名和自建服务器</em></p>

## 📦 安装与首次连接

> DSH Carry 1.3.0 支持 DSH `0.2.x`（从 `0.2.2-rc.1` 起，Node.js `>=24.9.0`）、`0.3.x`（含 `0.3.0` 各 RC 版）和 `0.4.0-alpha.1`。后两者要求 Node.js `^24.22.3 || >=26.13.1`。

### 方式一：让本地 AI 帮你配（推荐）

把下面这段话发给你的本地 AI（DSH、Claude Code、Cursor 等），它会先只读检测电脑环境，等你确认后再一步步装好：

```text
请先阅读 https://raw.githubusercontent.com/winlin926/dsh-carry/main/docs/ai-setup.md
先只读检测电脑现有的环境和已装工具，告诉我最省事的联网方案，
等我确认后再安装并配置 dsh-carry。
```

完整说明见 [AI 快速上手指南](docs/ai-setup.md)。

### 方式二：手动安装

- **DSH 桌面版**：打开「插件 → 添加插件」，搜索 `@winlin926/dsh-carry` 安装。
- **DSH CLI / `dsh web`**：运行以下命令后重启宿主（将 `default` 替换为你的配置名，如 `default` 或 `web`）：

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

### 选择手机端并配对

**Android App（Android 8.0 及以上，arm64-v8a）** · 在电脑端「远程控制」面板打开「获取 Android App」，用手机扫描下载码。可选 GitHub 直连，局域网下载可用时也可以从电脑下载。也可在 [GitHub Releases](https://github.com/winlin926/dsh-carry/releases) 下载 APK。安装后，在 App 内扫描下方步骤中的配对码。

**手机浏览器** · 直接按下面的步骤操作。原来已配对的浏览器可以继续使用，改用 App 时需要单独配对。

1. 在电脑端 DSH 侧栏打开「远程控制」，在「连接与设备」点击 **开启连接**（同一 Wi‑Fi 下即可直接扫码；若电脑有多个网卡，可点二维码上方的 **同一 Wi-Fi** 下拉切换网卡地址）。
2. 如需外出跨网使用，点右侧 **一键开启外网**，或切到「外网访问」配置 Tailscale / Cloudflare / 自定义域名 / 自建服务器。
3. 用 App 扫描配对码，或用手机扫码后在浏览器打开。电脑端核对设备名，首次外网配对还要核对两端指纹，一致后再批准。

> 只批准你信任的设备。配对后，手机可以用你在电脑上的权限操作 DSH。手机丢失时，请在电脑端撤销该设备的授权。

点击电脑名称即可改名。「开启连接」和「关闭连接」控制远程连接并记住上次的连接状态（首次安装默认关闭，关闭后仍保留已保存的设备授权）。

点击标题旁版本号可检查更新。发现新版本后，确认更新才会安装，再按提示重启 DSH。

## 📱 手机端体验

| 常见场景 | 手机上可以直接做什么 |
| --- | --- |
| 离开工位，长任务还在跑 | 实时查看流式回复、随时补充指令，开启「手机屏幕常亮」保持屏幕常亮 |
| 工具执行等待审批或 AI 提问 | 在手机直接查看详情并批准/回复；开启「手机消息通知」后，电脑处理完自动撤回手机通知 |
| 需要看生成的代码或网页 | 直接下载工作区文件，或在手机浏览器内实时预览 HTML 网页 |
| 在 Wi‑Fi 与移动网络间切换 | 提前配置外网访问，切网后 Carry 会检测可用线路并尝试重连 |
| 管理多台电脑 | 在 Android App 中分别添加电脑，或用浏览器访问自建服务器的 `/hosts` 切换主机 |

<p align="center">
  <img src="assets/mobile-control-center.png" width="260" alt="手机端专属远程控制中心：电脑防休眠、线路偏好、通知与屏幕、当前手机管理" />
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="assets/demo.gif" width="260" alt="26 秒实机录屏：回答提问卡片、查看工具输出并打开工作区 HTML 预览" />
</p>
<p align="center"><em>左：手机端专属控制中心 · 右：26 秒实机录屏（回复提问 · 工具输出 · HTML 预览）</em></p>

<details>
<summary><strong>查看更多手机实机截图（7 张）</strong></summary>

<p align="center">
  <img src="assets/mobile-tools.jpg" width="31%" alt="手机上的工作区工具与审批入口" />
  <img src="assets/mobile-html-preview.jpg" width="31%" alt="手机上的工作区 HTML 预览" />
  <img src="assets/mobile-chat.jpg" width="31%" alt="手机上已有的对话和消息输入框" />
</p>
<p align="center"><em>工作区工具 · HTML 预览 · 继续对话</em></p>

<p align="center">
  <img src="assets/mobile-boot.png" width="23%" alt="启动页预览" />
  <img src="assets/mobile-session.jpg" width="23%" alt="手机浏览器中的 DSH 新会话" />
  <img src="assets/mobile-settings.png" width="23%" alt="手机上的 DSH 通用设置" />
  <img src="assets/relay-hosts.png" width="23%" alt="自建服务器 /hosts 多机切换中心" />
</p>
<p align="center"><em>启动页 · 新会话 · 通用设置 · 多机切换（/hosts）</em></p>

</details>

## 🌐 离开同一 Wi‑Fi 后怎么连？

在「外网访问」中配置线路后，点击 **检测延迟**。只有通过身份核验的网关和自建服务器参与排名。Cloudflare 临时通道未开启时，显示的边缘估算仅供参考。

| 方式 | 适合人群 | 说明与教程 |
| --- | --- | --- |
| **一键开启外网（推荐）** | 不想买域名和服务器的新手 | 已装 Tailscale 自动开通免费固定 HTTPS 地址（重启不变）；未装时自动降级为 `cloudflared` 免账号临时通道。[Tailscale 3 分钟指南](docs/public-access-tailscale.md#零基础-3-分钟开通-tailscale配合一键开启外网) |
| **自定义域名（支持多条）** | 已有 FRP / ZeroNews / cpolar / Cloudflare Tunnel / Caddy / DDNS | 转发至本机 `127.0.0.1:43128`（点击端口可按配置自定义，避免桌面版与 `dsh web` 冲突）；支持保存多条域名、并发测速与自动 ACME 证书续期。[Cloudflare](docs/public-access-cloudflare.md) · [Caddy](docs/public-access-caddy.md) · [SakuraFrp](docs/public-access-sakura.md) |
| **自建服务器（`remote-server`）** | 有云服务器，或需要手机切换多台电脑 | Docker 一键部署自己的中转服务器，提供 `/hosts` 多机切换中心。[自建服务器部署指南](docs/self-host.md) |

<details>
<summary><strong>自建服务器快速部署（Docker Compose）</strong></summary>

需要 Docker Engine 24+ 与 Compose v2，放行 TCP `80`/`443`：

```sh
git clone https://github.com/winlin926/dsh-carry.git && cd dsh-carry/remote-server
cp .env.example .env   # 填写 SITE_ADDRESS、PUBLIC_ORIGIN (https://...) 与 ACME_EMAIL
docker compose up -d --build
```

> 自 1.1.0 起自建服务器隧道协议升级为 v2，且配对认领要求设备持有证明；请将电脑插件与 `remote-server` 同步升级到 `1.1.0` 或更高版本。升级与备份说明见[自建服务器部署指南](docs/self-host.md#6-升级)。

</details>

<details>
<summary><strong>常见问题：手机消息推送、SSH 隧道与远端 Linux</strong></summary>

- **手机锁屏消息推送支持哪些设备？**
  - **iPhone / iPad**：用 Safari 打开外网 HTTPS 地址后「添加到主屏幕」，即可原生支持锁屏推送（走苹果 APNs，国内直连可用）。
  - **Android**：带谷歌服务框架（GMS）且可访问 FCM 的浏览器支持离线锁屏推送；无谷歌服务的国产安卓手机会自动降级为浏览器前台直连通知。
- **旧系统 WebView 机型（如华为/荣耀 Chrome 99）渲染错位或卡顿怎么办？**
  - Android 客户端统一内置 **GeckoView 150**（`arm64-v8a`，包名 `com.winlin926.dshcarry`），原生支持 CSS Anchor Positioning 等现代特性，不依赖升级系统 WebView，也无需兼容补丁。可通过 `./gradlew assembleDebug` 自行构建。
  - 主会话通过原生 SurfaceView 显示 DSH 官方网页和插件。应用进程仍在运行时，切回前台会重接显示表面，保留当前页面。文件预览继续使用独立的浏览会话，不接入主会话的原生桥接。
- **Android 启动页的浪花和数字表示什么？**
  - 浪花随加载进度推进，等待时会回落。初始化插件时，右侧显示已处理数量和插件总数。标语和提示跟随系统语言，中文环境显示中文，其他语言环境显示英文。
- **Android 系统返回键怎么用？**
  - 返回键先取消文本选择，或逐层收起键盘、搜索、子菜单、弹窗、抽屉和详情页。收起键盘时会取消对话输入框的选区，保留草稿。从轨迹、上下文或编队等会话视图直接回到当前「对话」。
  - 在同一个已就绪的对话主界面（包括已绑定工作区的新会话）内，2 秒内按两次返回才会回到主机列表。在主机列表再按两次返回可退到后台。两处提示都只在当前页面显示。
  - 页面加载中、插件界面无法识别或连接暂时中断时，不会根据连续返回退出。需要切换电脑时可在远程控制面板主动返回主机列表。配对页和连接失败页仍可直接返回。
  - 使用 Better Sidebar 时，返回键先关闭底部工作台的「＋」菜单，再折叠工作台。已打开的文件和侧边对话标签会保留。
  - 展开多条消息的「更多操作」后，返回键每次收起屏幕上最近展开的一条。正在执行的操作不会被中断。
- **支持 SSH 反向隧道或远端 Linux 服务器吗？**
  - 有 VPS 时可直接用 `ssh -R 127.0.0.1:43128:127.0.0.1:43128` 搭配 Caddy 接入（见 [Caddy 教程](docs/public-access-caddy.md)）；在远端 Linux 上运行 DSH 时，直接在该服务器安装本插件扫码即可。

</details>

> **🔒 安全与信任边界：只批准你信任的设备**
>
> - 已配对手机拥有接近本机操作 DSH 的权限；电脑端可随时重命名或一键撤销任意设备。
> - 公网转发或内网穿透服务会终止 TLS 并转发请求，节点运营者可能看到传输内容；本项目不托管任何公共节点，请只使用自己部署或明确信任的通道。

进一步阅读：[AI 快速上手指南](docs/ai-setup.md) · [自建服务器部署指南](docs/self-host.md) · [公网节点协议](docs/public-node.md) · [插件能力与宿主接口](docs/features.md) · [发布说明](docs/release-notes.md) · [更新日志](CHANGELOG.md)

## 相关工具

[mobile-review](https://github.com/winlin926/mobile-review)：手机真机预览本地开发页面，并通过 MCP 把点选批注交给编码 Agent。

## 📄 致谢与许可

感谢 [copylee711/dsh-remote-control](https://github.com/copylee711/dsh-remote-control) 的早期实现。本项目以 MIT 协议开源，版权声明见 [LICENSE](LICENSE)。
