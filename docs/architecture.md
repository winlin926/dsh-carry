简体中文 · [English](architecture.en.md) · [返回首页](../README.zh.md)

# DSH Carry 技术架构

会话、工具和文件都在电脑上的 DSH 中运行。手机打开同一套 Web 界面。排查连接时，先确认执行任务的电脑、扫码入口和当前传输线路。

| 运行位置 | 入口和构建产物 | 主要职责 |
| --- | --- | --- |
| DSH 宿主进程 | [src/index.ts](../src/index.ts) → `lib/index.js` | 接入 Cordis，初始化控制器、宿主认证、网关与推送 |
| DSH Web 客户端 | [src/client/index.tsx](../src/client/index.tsx) → `lib/client.js` | 注册侧栏与设置插槽，根据调用身份显示桌面面板或手机控制中心 |
| 手机页面 | [src/boot/entry.ts](../src/boot/entry.ts) → `lib/boot.js` | 在宿主前端启动前安装传输适配、恢复、文件链接和触控增强 |
| Android 应用 | [LaunchRouterActivity](../android/app/src/main/java/com/winlin926/dshcarry/ui/LaunchRouterActivity.kt) → APK | 选择主机、启动 GeckoView、处理系统能力和更新 |
| 自建服务器 | [remote-server/src/main.ts](../remote-server/src/main.ts) | 独立 Node.js 服务，管理节点身份、配对关系、浏览器会话和反向隧道 |

## 从扫码到会话

1. [控制器](../src/host/controller.ts)按当前配置启动 [Carry 网关](../src/gateway.ts)。外网代理只转发到面板显示的端口，避免公开 DSH 内部端口。
2. [配对服务](../src/pairing.ts)在电脑批准后授权设备。外网配对还需核对安全指纹。浏览器和 Android 独立配对。关闭远程会保留长期授权，撤销设备会断开连接并清理预览权限。
3. 网关检查 Host、来源和设备身份，用内部会话代理 HTTP 和 WebSocket。[管理入口](../src/host/manage.ts)限制手机权限，启停、配对审批和域名管理由电脑操作。
4. [启动脚本](../src/boot.ts)在宿主脚本前加载。网关每次鉴权后都读取宿主首页并检查启动脚本。只有脚本版本和宿主 HTML 都相同时才复用注入结果及压缩内容，完整页面的 ETag 匹配时返回 304。请求的脚本版本和当前入口配置都匹配时，网关直接返回对应的脚本缓存。[Service Worker](../src/browser/worker.ts)可先显示缓存首页，再用 Navigation Preload 检查更新。配对、管理和 API 请求不缓存。
   DSH 实时读取插件启用状态、运行阶段和预设。Carry 通过 [Cordis 服务隔离](../src/host/inventory.ts)仅为网关的清单查询缓存名称、描述和图标，尊重自定义隔离配置，停用时解除绑定。

   宿主提供 app-boot 的插件资源解析接口时，每个宿主配置单独保存一份 [inventory.json](../src/host/inventory-cache.ts)。重启、包管理变更、解析表替换或模块热重载后，首次查询按模块和解析基准核对包目录、清单、语言文件和图标，仅对新增或变化的条目调用 DSH 解析器。后续查询直接复用内存。开发链接和错误不缓存。文件核对使用文件标识、大小和修改时间，保留这些属性的手工改动可能无法识别。缓存损坏或 DSH 版本变化时重新生成。
5. [手机面板](../src/client/mobile-session.ts)从当前会话读取线路和延迟。切换已验证的入口时，面板保留显示，核对电脑指纹和新入口的配对设备后再允许修改设置。普通重连仍须匹配原设备。新版网关只返回当前设备和面板所需信息。面板可见时，带版本号的状态请求等待设置变化，最长 20 秒。关闭面板或切到后台会取消等待。旧版网关沿用前台定时刷新。

## 远程开关与待机

- 「关闭远程」断开网关、直连和 Carry 管理的隧道，停止公网巡检、证书自动续期计时、Web Push 监听和防休眠。常规配对和推送订阅保留，临时隧道授权随入口清除。关闭后，桌面面板和侧栏停止定时拉取状态，重新打开面板或窗口恢复焦点时重新读取。
- 开启后，侧栏等待本机或中继配对变化，最长 20 秒。公网巡检只跟随当前网关，健康且无人使用时每 120 秒检查一次，有连接、待配对或上次失败时缩短至 30 秒。手动测速只检查已保存的地址和就绪的隧道。中继定期发来心跳时，电脑只需回应，旧中继仍由电脑主动保活。
- Android 启用后台通知后，首次请求立即获得状态，后续请求等待审批、提问或任务状态变化，前台最长 25 秒，后台最长 50 秒。等待通知的请求不计入在线设备。断网暂停，联网立即重查，电脑持续不可达时重试间隔最长 120 秒。旧宿主沿用短轮询。手机页面隐藏时暂停 WebRTC 定时测速，保持通道可响应心跳。

## 线路与文件

- [连接策略](../android/app/src/main/java/com/winlin926/dshcarry/ui/ConnectionPolicy.kt)先按每台电脑的设置筛选地址。自动模式允许局域网、公网、中继和 WebRTC。两种限定模式只使用对应入口，均不协商 WebRTC。浏览器只能限定已打开的入口，设置按站点和电脑指纹保存。
- [线路检测](../android/app/src/main/java/com/winlin926/dshcarry/ui/RouteProbes.kt)并行检查允许的入口。Android 在建连后计时，到收到发现响应头为止。网关收到 `X-DSH-Probe: 1` 时先发响应头，再生成发现文档。App 仍须读完文档、核对身份，连接和读取都受原有时限约束。旧网关也能响应，读数可能包含生成文档的时间。网关最多复用 5 秒的网卡信息来发布线路提示，选择网卡和签发授权时仍读取当前地址。
- 远程控制面板复用会话的入口采样，已有 HTTP 测速在进行时不再自动补发 `/rc/ping`。Android 设备页和会话内的线路面板使用共享 I/O 线程池，每个页面最多并发探测 6 个入口。10 秒内可复用同一电脑、入口、线路类型和网络的读数。停留到读数过期会补测一次，下拉刷新和重新检测会立即实测。WebRTC 单独测速，自建服务器的节点响应与到电脑的会话延迟分开。自动切线仍要重新探测、核对身份和验权。
- Android 设备页和会话中的切换面板共用一套布局，切换网格和列表不会重新测速。设备列表复用测速响应中的发现文档。只有保存的主地址可以更新电脑资料，新增的允许地址单独补测。改名不会使正在进行的测速失效。App 内的更新提示直接读取原生检查结果。
- 启动预探测和从设备列表打开会话共用同一套时限。局域网探测最多 1 秒，移动网络或底层网络未知时经 VPN 探测局域网最多 400 毫秒，公网和中继最多 2 秒。各地址并行探测，首轮可用完整时限，结果不确定时只用剩余时间补测一次。首个通过验权的地址立即胜出，整轮等待上限为最长探测时限加 6 秒验权时间。
- [连接管理](../android/app/src/main/java/com/winlin926/dshcarry/ui/HostConnection.kt)并行验证候选入口，与 Gecko 和本地状态初始化重叠。已认证的 HTTPS 入口通过 `POST /rc/connection` 提供电脑指纹、地址和设备独立的局域网凭据。多个网卡共用一次授权。局域网地址须通过新鲜随机挑战，再写入专用 Cookie。旧版宿主可沿用独立配对，App 不再复制公网 Cookie。中继节点和目标电脑分别校验。合并公网地址还要求验证电脑对新域名的 Ed25519 签名，不支持验证时保留独立记录。
- 在 Wi-Fi 或以太网下，已配对电脑的已知入口都失效时，[Android](../android/app/src/main/java/com/winlin926/dshcarry/net/LanRecovery.kt) 向局域网 UDP 43128 发送随机查询。[运行中的 HTTP 网关](../src/gateway/lan-discovery.ts)仅向请求方返回随机值、电脑指纹和当前 TCP 端口。手机只采用回包的私网源地址，核对发现文档及绑定新地址和随机挑战的 `/rc/lan-proof` 后才写入会话 Cookie。只保留最近验证过的新地址，原配对、草稿及电脑标识保持不变。仅公网模式不发起查询。局域网 HTTPS 仍使用受信任域名。
- 前台有备选线路或正在使用局域网时每 30 秒复查，局域网连接断开、恢复前台或请求连续变慢时提前检查。切回自动选路后，App 先比较已保存的线路，后台发现新线路后再复查。Android 报告新网络后立即并行探测。各入口先匹配指纹，再独立验权。优先使用已有授权，其他候选都不可用时才在选路中兑换一次性公网凭据。VPN 下，页面和选路共用首次局域网探测。
- Gecko 完成主文档加载后，桥接优先识别网关给出的授权和撤销标记，再按主文档 HTTP 状态识别无标题代理错误。已加载却没有启动信号的工作区在启动期限到达时显示连接失败和重试操作。
- 原线路可用时，跨入口通常须连续两次快至少 3 毫秒且改善至少 10%。从 500 毫秒以上降至 50 毫秒以内可跳过第二轮。[页面内选路](../src/boot/line-selector.ts)参考实际请求延迟、失败、抖动和传输速度。只有确定未发出的写入才允许换路重试。
- 同一页面切换公网与 WebRTC 时，[连接管理](../src/remote-runtime.ts)只迁移 DSH 的主连接，其他插件自行管理连接。切网后，网关或中继可通过 WebSocket Ping/Pong 核实同线路上唯一的浏览器主连接。旧端或多个标签页无法确定时，继续由 DSH 管理重连。普通 401/403 会触发授权复核，只有明确撤销才强制刷新缓存页面。
- DSH 负责跟随会话事件和重连后补齐历史。启动结束后，Carry 解除对[插件加载器](../src/boot/host-loader.ts)的观察。重连期间收到的首页更新留到下次打开。
- Android [会话传输](../android/app/src/main/java/com/winlin926/dshcarry/engine/SessionTransport.kt)把页面地址与网络入口分开。切换到已验证的其他入口时，后台 Gecko 会话用该站点的 Cookie 打开受保护的 `/rc/session-transport`。核对电脑指纹后，内置扩展用一次性标识连接两个页面的消息端口，转发工作区请求和套接字。返回原入口时释放后台会话。旧版页面没有注册通道时沿用换页恢复，传输页加载失败时保留当前页面。
- [恢复与状态提示](../src/boot/recovery.ts)在正常切网期间保持静默（有上限宽限），仅在持续重连时通过 `html[data-carry-connecting]` 与顶栏 `<nav>` 原地交叉淡显连接状态，恢复后淡出；点击状态可直接重试，或在等待局域网、离线及可切公网时按需展开统一连接气泡（支持重试与切至公网，绝不自动弹出或占用输入区），授权失效时展示居中的失效弹窗。Android 原生层不再在会话页叠放顶部横幅。
- **后台热会话保留（L1）**：[ParkedSession](../android/app/src/main/java/com/winlin926/dshcarry/engine/ParkedSession.kt) 在所有健康退出（非撤销、非错误/配对页且未触发最低版本强制更新）的 `onDestroy` 时保留一个停用的 Gecko 主会话，最长 20 分钟；前台活动与恢复时提升为 `PRIORITY_HIGH`，挂起或停放时恢复 `PRIORITY_DEFAULT`。系统要求回收后台内存（`TRIM_MEMORY_BACKGROUND` 及以上）或旧系统报告 `TRIM_MEMORY_RUNNING_CRITICAL` 时提前释放。切换电脑、删除或撤销同样释放。
- **加密末帧瞬时衔接（L2）**：[SessionSnapshot](../android/app/src/main/java/com/winlin926/dshcarry/ui/SessionSnapshot.kt) 在会话稳定空闲（避开弹层、输入法和线路检查）及离开前（`onUserLeaveHint` / `onPause`）截取缩放 WebP 末帧，使用 Android Keystore AES-GCM（绑定 `hostId` AAD）连同深浅色、屏幕方向和时间戳（24 小时有效）原子写入 `noBackupFilesDir/session_snapshots/`。同一台电脑的画面、尺寸、主题和方向未变且文件仍有效时，跳过重复压缩、加密和写盘。冷启动时直接展示带半透明顶栏「恢复中」胶囊的全屏末帧遮罩替代白屏转圈（读取上限 280 ms，冷启动 `GeckoRuntime` 延后至末帧绘制后创建，同时立即发起入口探测；就绪后 150 ms 交叉淡出，并设 5 秒兜底释放）。主题或方向不匹配、撤销授权、删除电脑或选中「预览画面」清理时，删除对应电脑的快照。
- **规范 HTTPS 零等待冷启与并行挂接（L3）**：Service Worker 首次访问即把 `/` 写入 `SHELL_CACHE` 并经桥接上报 `dsh-rc-shell-cached`；[CachedShellLaunchPolicy](../android/app/src/main/java/com/winlin926/dshcarry/data/AppPreferences.kt) 为未撤销电脑选定单一已缓存的规范 HTTPS 源（优先主地址，其次允许的公网、中继或局域网 HTTPS 入口），让 Gecko 在桥接就绪后以 0 ms 等待直接加载缓存壳页（飞行模式下也不短路到离线错误页），同时并行竞争局域网预探测与连接鉴权，胜出的更优线路（如局域网）在传输端口就绪后经 [SessionTransport](../android/app/src/main/java/com/winlin926/dshcarry/engine/SessionTransport.kt) 无重载热挂接。未缓存首次启动与纯 HTTP 局域网主机仍沿用先探测后加载路径。同源未撤销场景下，[本地恢复](../android/app/src/main/java/com/winlin926/dshcarry/ui/SessionCheckpoint.kt)（Android Keystore 加密保存会话标识、纯文本草稿和阅读位置，最长 1 天）可免网络往返直接本地生效，优先经 `uiWorkspace.openSession` 恢复并仅回填匹配会话的空输入框。
- **IndexedDB 离线回填与实时续接（L4）**：[offline-cache.ts](../src/boot/offline-cache.ts) 与 [offline-protocol.ts](../src/boot/offline-protocol.ts) 在传输层被动录制 `/api/remote.mux` 实时帧、`/api/session/list` 和 `/api/models/catalog` 到同源 IndexedDB（`dsh-rc-offline-v1`，LRU 保留最近 4 个会话、单会话最多 120 条连续事件并按需标记 `hasMore`，且强制归一化 `running: false`）。会话活动时间按 ID 索引更新，投影变化只替换对应会话的记录。无效或重复的活动通知不会触发写入。基础数据、会话变更和各会话历史分开存储，在同一事务中写入。旧版整份快照仍可读取。其他标签页写入后，下一次保存使用当前页面的完整状态，防止不同页面的数据混合。离线冷启时 0 ms 立即提供 Virtual Gen 1 回填；在线冷启时先与真实实时 WebSocket 竞速 200 ms，快网直接以单次握手进入实时通道，避免双次水合抖动与额外 RPC；慢网或离线则先展示 Gen 1 缓存，并在后台真实连接连通、预取 `/api/session/list` 后无缝切入 Gen 2 实时同步（防御游标回退、主机/指纹不匹配与桌面已删会话）。Android 清除离线对话时，[数据库连接](../src/boot/offline-database.ts)收到 `versionchange` 后关闭。页面丢弃旧快照、待写入内容和清理前请求的迟到结果，保留当前连接和编辑器。
- **Android 存储空间**由 [CacheStorage](../android/app/src/main/java/com/winlin926/dshcarry/data/CacheStorage.kt) 汇总每台电脑的所有线路，按协议、主机和端口区分来源。多台电脑共用的来源、无法归属的旧地址和跨站分区缓存单列为共享缓存。内置扩展的 [存储接口](../android/app/src/main/assets/extensions/dsh-carry-bridge/storage.js) 只在设置中异步遍历 Gecko 网络缓存索引和站点列表，只读查询 CacheStorage 和 IndexedDB 元数据来估算 Carry 的占用。读取失败时保留可统计的部分并提示重试。清理前重新核对电脑和来源的归属，等待 Gecko 网络缓存、CacheStorage 和 IndexedDB 的删除结果。只有全部成功才扣减选中项，不重新加载页面。打开的会话会在后续使用中生成新缓存。升级 GeckoView 时需核对元数据格式。
- [自建服务器](self-host.md)通过电脑主动建立的 [WSS 隧道](../src/service-node.ts)转发请求。节点身份与主机身份的区别见[节点协议](public-node.md)。
- [文件预览](../src/workspace-preview.ts)校验真实路径、文件句柄和 48 MiB 上限。HTML 在沙箱中加载配套资源，额外文件由用户逐次批准，敏感路径始终禁止。Windows 限制目录联接访问时，网关只用联接信息查找同一设备已打开的预览，并重新核对原入口。文件读取仍遵守系统访问限制。

## 配置与恢复

| 所在位置 | 持久化内容 | 排查注意事项 |
| --- | --- | --- |
| 电脑端 `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`、`preferences.json`、`devices.json`、`public-nodes.json`、`service-nodes.json`、`inventory.json` | 未设 `DSH_HOME` 时以 `~/.dsh` 为根。不同配置名彼此独立，切错配置可能看起来像丢失配对 |
| 同一配置目录 | `vapid.json`、`push-subscriptions.json`、`boot-reports.jsonl` | 启动报告按大小裁剪。分享前仍要检查路径和地址，勿提交凭据、二维码或预览链接 |
| 自建服务器 `DATA_DIR` | `remote-server.sqlite`、`node-identity.json`、`pairing-key.json` | 一并保留身份、配对密钥和数据库，按部署指南做一致性备份 |
| 手机 | 浏览器或 GeckoView 的站点数据（含同源 IndexedDB `dsh-rc-offline-v1`）、Android Keystore 加密末帧与草稿、客户端主机记录、线路缓存 | 清除站点数据可能需要重新配对。应用内清理缓存保留配对和草稿。切换连接方式不能代替撤销授权 |

Android 无法解析设备列表时会保留原数据并暂停写入。删除电脑时会清除该电脑的本地草稿、加密末帧、已缓存壳页记录和局域网凭据，保留其他电脑仍在使用的站点登录状态。

[构建配置](../tsdown.config.ts) · [Android 回归手册](android-regression.md) · [发布工作流](../.github/workflows/publish.yml)
