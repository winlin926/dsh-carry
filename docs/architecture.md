简体中文 · [English](architecture.en.md) · [返回首页](../README.zh.md)

# DSH Carry 技术架构

本文按 v1.3.0 的代码组织，面向维护插件、Android 客户端和自建服务器的开发者。首次安装请看[快速开始](../README.zh.md#快速开始)。排查问题时，先确定**哪台电脑执行任务、手机从哪个入口进入、当前请求实际走哪条线路**。这三件事可以分别变化。

## 1. 组件与运行边界

DSH 在电脑上持有会话、运行工具并访问工作区。Carry 把同一套 DSH Web 界面交给手机，负责建立连接、识别设备、转发请求和补充移动交互。Android 客户端在此基础上提供主机管理、原生导航、文件选择和后台提醒。只有选择自建服务器方案时，才需要部署 `remote-server`。

```mermaid
flowchart TB
  App["Android · GeckoView"] --- Web["DSH Web UI + Carry boot.js"]
  Browser["浏览器 / PWA"] --- Web
  Web -->|LAN HTTP/HTTPS| GW
  Web -->|HTTPS| Tunnel["Funnel / Cloudflare / 反向代理"]
  Tunnel --> GW
  Web -->|HTTPS| Relay["remote-server · /hosts"]
  Web <-->|WebRTC DataChannel| Peer
  subgraph PC["电脑端 DSH"]
    Agent["ServiceNode"] -->|outbound WSS| Relay
    Agent -->|回环| GW
    Peer["直连桥接"] -->|回环| GW
    GW["Gateway"] -->|HTTP / WS| DSH["DSH WebServer"]
    GW -->|设备身份| M["管理操作分发"]
    UI["桌面面板"] -->|本机身份| M
    M --> C["HostController"]
    C -.->|启停| GW
  end
```

实线表示主要通信路径，虚线表示生命周期管理。图中自建服务器的 WSS 连接由电脑主动建立，建立后可双向传输。WebRTC 是配对后的可选数据通道。图中省略了发现、信令和旧版兼容分支。

| 运行位置 | 入口和构建产物 | 主要职责 |
| --- | --- | --- |
| DSH 宿主进程 | [src/index.ts](../src/index.ts) → `lib/index.js` | 接入 Cordis，初始化控制器、宿主认证、网关与推送 |
| DSH Web 客户端 | [src/client/index.tsx](../src/client/index.tsx) → `lib/client.js` | 注册侧栏与设置插槽，根据调用身份显示桌面面板或手机控制中心 |
| 手机页面 | [src/boot/entry.ts](../src/boot/entry.ts) → `lib/boot.js` | 在宿主前端启动前安装传输适配、恢复、文件链接和触控增强 |
| Android 应用 | [LaunchRouterActivity](../android/app/src/main/java/com/winlin926/dshcarry/ui/LaunchRouterActivity.kt) → APK | 选择主机、启动 GeckoView、处理系统能力和更新 |
| 自建服务器 | [remote-server/src/main.ts](../remote-server/src/main.ts) | 独立 Node.js 服务，管理节点身份、配对关系、浏览器会话和反向隧道 |

[构建配置](../tsdown.config.ts)把宿主、React 客户端和页面启动脚本分开打包。`client.js` 由 DSH 模块加载器加载，`boot.js` 由 Carry 网关提供。桌面面板正常并不能证明手机启动脚本已经更新。

## 2. 宿主启动与关闭

1. [cordis.patch.yml](../cordis.patch.yml) 注册插件。`apply()` 按 DSH 配置名加载主机身份，复用宿主 WebServer。缺少该服务时，在回环地址上启动一个 WebServer。
2. [network.ts](../src/host/network.ts) 按宿主能力建立内部认证。旧接口通过 `authenticatedUrl` 和 `authorizeIndex` 取得宿主 Cookie。新接口注册内部认证提供者并创建 owner peer。关联服务优先读取属性，再尝试 `connection:authentication` 和旧点号键名。
3. [HostController](../src/host/controller.ts) 初始化偏好、设备和外网配置。管理入口注册完成后，`restoreConnection()` 才按已保存的状态恢复连接。首次安装默认关闭。
4. 开启连接时，控制器选择局域网、固定网关、自建服务器或临时通道的启动计划。启动和停止经队列串行执行，`generation` 使已经过期的异步结果失效。替换外网通道的回退逻辑见 [quick-public-coordinator.ts](../src/host/quick-public-coordinator.ts)。
5. 用户关闭连接时，控制器使配对票据失效，关闭网关、直连和相关隧道，释放防休眠并保存关闭状态。宿主卸载插件时调用 `stop({ persist: false })`，保留下次启动要恢复的偏好。

**监听边界**　宿主 WebServer 与手机访问的网关是两个监听端。网关通常监听 `0.0.0.0`，允许的 Host、设备认证和来源检查仍由网关执行。反向代理应指向面板显示的 Carry 转发端口，不能直接公开宿主内部端口。

## 3. 配对、授权与撤销

### 局域网和直接转发到网关的外网入口

下图展示一次成功配对的关键请求。手机可在电脑确认前轮询认领结果，图中只画一次。自建服务器使用下一节的独立票据流程。

```mermaid
sequenceDiagram
  participant P as 手机
  participant G as Gateway
  participant S as PairingService
  participant D as 电脑面板
  D->>S: issue()
  S-->>D: 配对码
  P->>G: GET /pair
  P->>G: POST /rc/pair/request
  G->>S: request()
  S-->>G: id + key
  G-->>P: id + key
  D->>S: 允许或拒绝
  P->>G: POST /rc/pair/claim
  G->>S: claim()
  S-->>G: state
  alt 已批准
    G-->>P: Set-Cookie (dsh_rc)
    P->>G: GET /
    G-->>P: DSH HTML + /rc/boot.js
  else 待确认、已拒绝或已过期
    G-->>P: 不签发设备 Cookie
  end
```

- [PairingService](../src/pairing.ts) 签发的网关配对码有效期为 5 分钟。配对参数放在 URL 片段中，由[配对页](../src/pages/pairing-script.ts)读取并提交。相同有效票据和重试标识可找回待确认请求，避免响应丢失后反复创建请求。
- [网关路由](../src/gateway/routes.ts)在外网配对时校验指纹。电脑批准时会再次核对请求 ID、设备名和主机指纹。手机凭请求 ID 和认领密钥取得结果，批准前不会获得设备 Cookie。
- [GatewayAuth](../src/gateway/auth.ts) 使用 `dsh_rc` 识别浏览器或客户端。普通授权按 30 天空闲期续期。临时外网入口的授权仅在内存中存在，Cookie 最长 24 小时，关闭临时入口后需重新配对。
- 撤销设备会断开其连接并清理预览授权。仅关闭连接会保留长期配对记录。浏览器与 Android 应用使用不同的 Cookie 存储，需要分别配对。

### 自建服务器

[节点发现](../src/remote/node-api.ts)通过 `/.well-known/dsh-remote` 区分单机网关 `gateway` 和多主机服务 `service`。节点身份与该节点上的主机身份各自独立。遇到身份变化，先检查节点配置和指纹，确认变更原因后再决定是否信任新身份。

[ServiceNodeCoordinator](../src/host/service-node-coordinator.ts) 管理注册、配对票据和设备映射。[服务器配对路由](../remote-server/src/http/routes/pairings.ts)处理一次性票据认领、设备持有证明及确认。用户在手机确认目标，在电脑批准后才能建立设备与主机的关系。断线时未确认送达的决定可以重发。`/hosts` 选择浏览器当前访问的主机。

## 4. 请求如何到达 DSH

### 同一个管理路径，两种权限

`POST /api/dsh-remote-connect/manage` 既用于电脑面板，也用于手机控制中心。调用方身份由入口决定，不能由请求正文声明。

| 入口 | 身份判断 | 可执行的操作举例 |
| --- | --- | --- |
| 本机 HTTP 或桌面 IPC | [宿主入口](../src/index.ts)校验宿主身份。HTTP 还检查回环来源和同源，拒绝远程标记及网关内部凭据 | 启停连接、批准配对、管理域名和撤销其他设备 |
| 手机网关 | [Gateway](../src/gateway.ts) 校验设备，传入 `local=false` 和调用设备 ID | 查看状态、修改本机名称、解除自身配对、调整线路偏好、控制电脑防休眠，以及浏览和新建工作区目录 |

[manage.ts](../src/host/manage.ts) 用 `localOnly`、`requireCallerDevice` 和各操作的参数检查执行授权，远程目录浏览与新建由 [directory-browser.ts](../src/host/directory-browser.ts) 校验路径边界。[管理契约](../src/shared/manage-contract.ts)定义双方共用的消息。增加操作时应同时检查远程返回字段和写入范围，不能只隐藏按钮。已授权手机仍能通过 DSH 界面操作工作区和工具，管理面板的限制不等于只读会话。

### 页面与数据

1. 网关对发现、配对、下载、预览等路径分别执行准入规则，其余请求经过设备和来源检查。直连与中继设备标记只在回环连接上解析，并重新检查设备授权。
2. 手机请求首页时，网关取得 DSH HTML。[injectBoot](../src/boot.ts) 把带内容指纹的 `/rc/boot.js?v=<hash>` 放在宿主脚本之前，并补齐必要的 viewport 和 PWA 元数据；首页按客户端协商以 gzip 压缩返回并附 `Link: rel=preload` 提前提示启动脚本。匹配当前指纹的启动脚本以预压缩 gzip 和 `private, max-age=31536000, immutable` 返回，免去二次打开的 304 阻塞往返；无参数或不匹配指纹的请求回退到 `private, no-cache` + ETag 校验。
3. [网关代理](../src/gateway/proxy.ts)使用内部会话访问 DSH，处理 HTTP 和 WebSocket，剔除上游 `Set-Cookie` 并改写回环重定向。手机无需取得电脑端 DSH 的登录 Cookie。
4. 启动脚本安装 `__DSH_TRANSPORT__`，将连接状态暴露给 `__DSH_RC_CONNECTION__`。React 客户端将 DSH 的连接对象绑定到该运行时。支持 Service Worker 时，[静态资源缓存](../src/pwa-paths.ts)启用 Navigation Preload 并行加载首页文档，并按批次槽位缓存带哈希或版本号的前端、多批插件和版本化 `boot.js`，排除管理、配对和 API 路径；浏览器控制中心与 Android 设置页均可单独清除这些资源缓存而保留配对状态。

## 5. 线路选择与断线恢复

**入口**是页面从哪里打开，**线路**是后续请求怎样到达电脑。公网入口打开的页面也可能在配对后切换到 WebRTC 直连。普通局域网访问可以直接使用网关 HTTP 或 HTTPS，不依赖 WebRTC。

| 线路 | 经过的组件 | 关键行为 |
| --- | --- | --- |
| 局域网或外网转发 | 浏览器 → 可选隧道或反向代理 → Gateway | 页面沿访问入口连接，局域网 TLS 模式不提供 WebRTC 协商 |
| WebRTC 直连 | [boot-direct.ts](../src/boot-direct.ts) → [peer.ts](../src/direct/peer.ts) → [bridge.ts](../src/direct/bridge.ts) | 已配对设备通过 `/rc/direct/signal` 协商，DataChannel 上的请求回到网关重新鉴权 |
| 自建服务器 | [隧道中心](../remote-server/src/tunnel/hub.ts) ↔ [ServiceNode](../src/service-node.ts) → [转发目标](../src/service-node/forward-shared.ts) | 有设备身份的帧映射到本机网关。不带设备信息的兼容分支可使用内部宿主上游 |

- [线路记忆](../src/boot/route-cache.ts)按网络类型、入口等提示区分最近成功的线路，最多 8 项，24 小时过期。它不保存设备授权。[线路选择](../src/boot/line-selector.ts)综合用户偏好、连续失败和双向延迟。响应慢与连接失败分别处理。
- [传输层](../src/boot/direct-transport.ts)在切换时让既有套接字重新连接。失败后只有未取消的 `GET` 和 `HEAD` 可以尝试另一条线路。写入可能已经到达电脑，不能因响应丢失自动再发一次。
- [运行时](../src/remote-runtime.ts)区分 `starting`、`connected`、`reconnecting` 和 `blocked`。进入已连接状态要求宿主连接就绪、会话代次有效，并在观察到多路复用连接后确认它仍打开。设备被撤销时停止普通重试。页面是否可输入仍需另验。
- [恢复逻辑](../src/boot/recovery.ts)与[网络探测](../src/boot/route-probe.ts)协调重试。网络切换后，过期探测结果不能覆盖新状态。[DeferredSocket](../src/boot/deferred-socket.ts)延后辅助连接，优先恢复主会话。

### 自建服务器隧道

电脑主动连接 `/v1/tunnel`。路径中的 v1 是路由名称，握手帧中的 `tunnelProtocol` 才是隧道版本，当前为 2。发现协议、隧道协议、[直连协议](../src/direct/protocol.ts)和 Android 桥接版本分别演进。

[共享隧道协议](../src/remote/tunnel-protocol.ts)规定二进制帧依次为 4 字节大端头长度、UTF-8 JSON 头及负载。HTTP、SSE 和 WebSocket 共享隧道，单帧负载上限 48 KiB。发送积压达到高水位时暂停读取，降至低水位后恢复。隧道每 20 秒发心跳，60 秒无帧判失联。单个流的 120 秒空闲计时独立于隧道心跳，不能把两者当成同一种超时。

自建服务器终止 TLS，运营者可能看到转发内容。配对指纹用于确认身份，不提供内容的端到端加密。详见[节点协议](public-node.md)与[部署、备份和升级](self-host.md)。

## 6. Android、通知和文件

- **启动与主机选择**　[HostStore](../android/app/src/main/java/com/winlin926/dshcarry/data/HostStore.kt) 保存主机元数据和最近使用信息，不在主机 JSON 中保存 Cookie。启动时跳过明确撤销的地址，保留主机资料。[备用地址检查](../android/app/src/main/java/com/winlin926/dshcarry/net/RouteAccess.kt)结合已保存的指纹、目标入口的授权与 `/rc/ping`，禁止将公网 Cookie 复制到 HTTP。[会话 Activity](../android/app/src/main/java/com/winlin926/dshcarry/ui/SessionWebViewActivity.kt) 负责加载、进度、文件选择和返回行为。
- **原生桥接**　网页通过 [native-bridge.ts](../src/shared/native-bridge.ts) 检测 v1 接口及可选方法。[内置扩展](../android/app/src/main/assets/extensions/dsh-carry-bridge/)负责页面与原生消息交互，[GeckoSessionEngine](../android/app/src/main/java/com/winlin926/dshcarry/engine/GeckoSessionEngine.kt) 校验发件页面来源。无桥接的浏览器和缺少新方法的旧客户端仍需能使用基本会话。支持多线路的 Android 客户端通过可选的 `getRoutePreference()` 将本机偏好同步给页面，控制中心直接打开该电脑的线路选择页。
- **触控**　[mobile-gestures.ts](../src/boot/mobile-gestures.ts)协调侧栏、选区和原生返回请求。[mobile-composer.ts](../src/boot/mobile-composer.ts)在触控浏览器、PWA 和 App 中按可用宽度布局消息操作。附件面板只在 App 中启用，浏览器保留原生选字和文件选择。宿主 DOM 变化时，应验证原生输入和 DSH 原按钮仍可访问。
- **通知**　[会话观察器](../src/push/session-observer.ts)跟踪待处理事项。浏览器可按环境使用 Web Push 或前台提醒。Android 的[通知服务](../android/app/src/main/java/com/winlin926/dshcarry/notify/NotificationMonitorService.kt)使用对应来源的会话凭据请求 `pushHeartbeat`。缺少已就绪的会话时等待前台恢复。普通 403 会退避重试，只有同时收到 `X-DSH-Access: revoked` 才停止对应地址的监听。
- **文件**　[文件链接拦截](../src/boot/file-links.ts)将本地文件请求送到 `/rc/workspace-file`。[预览服务](../src/workspace-preview.ts)检查绝对路径、受保护目录、实际打开的文件和 48 MiB 大小限制。HTML 可在沙箱中运行脚本并加载公开 HTTPS 资源，XML、SVG 等文档使用独立沙箱。临时路径只允许访问入口、识别出的配套资源与用户本次确认的额外文件。额外文件通过原会话的 `/rc/preview-access` 确认，受保护路径始终禁止。预览空闲 2 小时或存在 12 小时后失效，最多保留 32 个站点。Android 的[独立预览](../android/app/src/main/java/com/winlin926/dshcarry/ui/PreviewActivity.kt)不复用主会话的原生桥接。

## 7. 状态与交付

| 所在位置 | 持久化内容 | 排查注意事项 |
| --- | --- | --- |
| 电脑端 `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`、`preferences.json`、`devices.json`、`public-nodes.json`、`service-nodes.json` | 未设 `DSH_HOME` 时以 `~/.dsh` 为根。不同配置名彼此独立，切错配置可能看起来像丢失配对 |
| 同一配置目录 | `vapid.json`、`push-subscriptions.json`、`boot-reports.jsonl` | 启动报告按大小裁剪。分享前仍要检查路径和地址，勿提交凭据、二维码或预览链接 |
| 自建服务器 `DATA_DIR` | `remote-server.sqlite`、`node-identity.json`、`pairing-key.json` | 一并保留身份、配对密钥和数据库，按部署指南做一致性备份 |
| 手机 | 浏览器或 GeckoView 的站点数据、客户端主机记录、线路缓存 | 清除站点数据可能需要重新配对。重置线路偏好不能代替撤销授权 |

[发布工作流](../.github/workflows/publish.yml)从版本标签构建 GitHub Release。签名配置齐全时，Android 作业构建并验签 APK，生成 SHA-256 与[更新清单](../scripts/make-android-update-manifest.mjs)。npm 发布使用独立的手动开关。请勿通过推送标签来测试打包。

电脑端[安装包服务](../src/host/android-apk.ts)验证来源、大小和摘要。只有本机或已授权的直接局域网请求可以准备局域网下载，下载令牌有效 30 分钟。它不能用于配对。[Android 安装器](../android/app/src/main/java/com/winlin926/dshcarry/update/ApkUpdateInstaller.kt)还会核对安装包、更新清单和当前应用的签名身份。

## 8. 变更与验证

| 现象或改动 | 首先检查 | 回归测试 |
| --- | --- | --- |
| 桌面能开面板，手机无法进入 | 主机授权、网关来源检查、首页和启动脚本 | [host](../tests/host.test.ts)、[gateway](../tests/gateway.test.ts)、[权限](../tests/manage-permissions.test.ts) |
| 网络切换后卡住或重复提交 | 探测代次、线路选择、主连接与写入路径 | [线路](../tests/line-selector.test.ts)、[探测](../tests/route-probe.test.ts)、[直连](../tests/boot-direct.test.ts) |
| 只有自建服务器失败 | 节点指纹、设备关系、隧道握手和心跳 | [端到端](../tests/relay-e2e.test.ts)、[中继测试](../remote-server/test/) |
| Android 返回、附件或通知异常 | 桥接能力、来源匹配、Web 扩展与原生状态 | [桥接](../tests/native-bridge-content.test.ts)、[手势](../tests/mobile-gestures.test.ts)、[真机回归](android-regression.md) |
| 预览失败或撤销后仍可访问 | 文件句柄、临时路径及设备撤销清理 | [预览安全](../tests/workspace-preview-security.test.ts)、[网关](../tests/gateway.test.ts) |

按 [package.json](../package.json) 使用指定的 Node.js 和 pnpm。Vitest 通过 [全局初始化](../tests/setup-boot.ts)在内存中打包当前启动脚本，测试不会读写 `lib/boot.js`。正式构建会替换宿主正在加载的产物。日常 DSH 链接开发目录时，请在包含当前改动的独立副本中构建。

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm qa:mobile
```

修改共享协议时，同时执行 `pnpm --filter dsh-remote-server run typecheck` 和 `pnpm --filter dsh-remote-server test`。Android 在 `android/` 下使用 JDK 21 执行 `.\gradlew.bat testDebugUnitTest lintDebug assembleDebug`。浏览器验收不能覆盖 Android 的系统返回、文件授权、锁屏和网络切换。进一步阅读[宿主接口对照表](features.md)。

### 构建和验收边界

- `pnpm typecheck` 检查插件、测试、Android 内容脚本和配对页面。Service Worker 使用独立的 WebWorker 类型环境。中继的 `#dist/` 导入在类型检查时指向源码，执行测试时指向本次构建产物。
- [Android 扩展](../android/bridge/content.ts)、手势和输入区共用[宿主选择器](../src/shared/host-dom.ts)。`pnpm qa:mobile` 检查选择器语法及真实宿主的会话、输入区、附件和侧栏入口。Gradle 用 Node.js 24.9+ 在构建目录生成 `content.js`。更新内置扩展时同步递增扩展清单版本。宿主结构不明时保留原有控件，不能据此认定聊天首页或安全重载。
- 保持 GeckoView 稳定版构件的完整版本号。升级时复核应用内扩展、Cookie、附件、返回和切网。Release 使用 R8，签名构建要保留对应的 `mapping.txt`。升级 AGP 到 8.13.2 或更高版本后可移除单独的 R8 版本覆盖。
- [真实 Hook 测试](../tests/panel-lifecycle.test.ts)验证轮询与清理。[切网测试](../tests/direct-e2e.test.ts)运行真实网关和 WebRTC，模拟网络与浏览器 Cookie 存储。Android 另测指纹、授权和镜像顺序。真机步骤见[回归手册](android-regression.md)。
