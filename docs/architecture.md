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
2. [配对服务](../src/pairing.ts)在电脑批准后授权设备。外网配对还需核对目标主机指纹。浏览器和 Android 独立配对。关闭连接会保留长期授权，撤销设备会断开连接并清理预览权限。
3. 网关检查 Host、来源和设备身份，用内部会话代理 HTTP 和 WebSocket。[管理入口](../src/host/manage.ts)限制手机权限，启停、配对审批和域名管理由电脑操作。
4. [启动脚本](../src/boot.ts)在宿主脚本前加载。网关鉴权后按完整 HTML 校验 ETag，未变化返回 304。[Service Worker](../src/browser/worker.ts)可先显示缓存首页，再用 Navigation Preload 检查更新。版本化资源可以复用，配对、管理和 API 请求不缓存。
   DSH 实时读取插件启用状态、运行阶段和预设。Carry 通过 [Cordis 服务隔离](../src/host/inventory.ts)仅为网关的清单查询缓存名称、描述和图标，尊重自定义隔离配置，停用时解除绑定。

   宿主提供 app-boot 的插件资源解析接口时，每个宿主配置单独保存一份 [inventory.json](../src/host/inventory-cache.ts)。重启、包管理变更、解析表替换或模块热重载后，首次查询按模块和解析基准核对包目录、清单、语言文件和图标，仅对新增或变化的条目调用 DSH 解析器。后续查询直接复用内存。开发链接和错误不缓存。文件核对使用文件标识、大小和修改时间，保留这些属性的手工改动可能无法识别。缓存损坏或 DSH 版本变化时重新生成。
5. [手机面板](../src/client/mobile-session.ts)从当前会话读取线路和延迟。切换已验证的入口时，面板保留显示，核对电脑指纹和新入口的配对设备后再允许修改设置。普通重连仍须匹配原设备。新版网关只返回当前设备和面板所需信息。面板可见时，带版本号的状态请求等待设置变化，最长 20 秒。关闭面板或切到后台会取消等待。旧版网关沿用前台定时刷新。

## 线路与文件

- [连接策略](../android/app/src/main/java/com/winlin926/dshcarry/ui/ConnectionPolicy.kt)先按每台电脑的设置筛选地址。自动模式允许局域网、公网、中继和 WebRTC。两种限定模式只使用对应入口，均不协商 WebRTC。浏览器只能限定已打开的入口，设置按站点和电脑指纹保存。
- [线路检测](../android/app/src/main/java/com/winlin926/dshcarry/ui/RouteProbes.kt)并行测量允许的入口，校验发现文档的身份。浏览器按当前入口和 WebRTC 分别发送 `/rc/ping`，不跨线路回退。App 通过会话桥接获取本轮直连结果。检测只反映可达性和延迟，切换时仍须验证访问权限。
- Android 设备页和会话中的切换面板共用一套布局，切换网格和列表不会重新测速。设备列表复用测速响应中的发现文档。只有保存的主地址可以更新电脑资料，新增的允许地址单独补测。改名不会使正在进行的测速失效。App 内的更新提示直接读取原生检查结果。
- 启动预探测和从设备列表打开会话共用同一套时限。局域网探测最多 1 秒，移动网络或底层网络未知时经 VPN 探测局域网最多 400 毫秒，公网和中继最多 2 秒。各地址并行探测，首轮可用完整时限，结果不确定时只用剩余时间补测一次。首个通过验权的地址立即胜出，整轮等待上限为最长探测时限加 6 秒验权时间。
- [连接管理](../android/app/src/main/java/com/winlin926/dshcarry/ui/HostConnection.kt)并行验证候选入口，与 Gecko 和本地状态初始化重叠。已认证的 HTTPS 入口通过 `POST /rc/connection` 提供电脑指纹、地址和设备独立的局域网凭据。多个网卡共用一次授权。局域网地址须通过新鲜随机挑战，再写入专用 Cookie。旧版宿主可沿用独立配对，App 不再复制公网 Cookie。中继节点和目标电脑分别校验。合并公网地址还要求验证电脑对新域名的 Ed25519 签名，不支持验证时保留独立记录。
- 前台有备选线路时每 30 秒复查，恢复前台或请求连续变慢时提前检查。切回自动选路后，App 先比较已保存的线路，后台发现新线路后再复查。Android 报告新网络后立即并行探测。各入口先匹配指纹，再独立验权。优先使用已有授权，其他候选都不可用时才在选路中兑换一次性公网凭据。VPN 下，页面和选路共用首次局域网探测。
- 原线路可用时，跨入口通常须连续两次快至少 3 毫秒且改善至少 10%。从 500 毫秒以上降至 50 毫秒以内可跳过第二轮。[页面内选路](../src/boot/line-selector.ts)参考实际请求延迟、失败、抖动和传输速度。只有确定未发出的写入才允许换路重试。
- 同一页面切换公网与 WebRTC 时，[连接管理](../src/remote-runtime.ts)只迁移 DSH 的主连接，其他插件自行管理连接。切网后，网关或中继可通过 WebSocket Ping/Pong 核实唯一的浏览器主连接。旧端或多个标签页无法确定时，继续由 DSH 管理重连。普通 401/403 会触发授权复核，只有明确撤销才强制刷新缓存页面。
- DSH 负责跟随会话事件和重连后补齐历史。启动结束后，Carry 解除对[插件加载器](../src/boot/host-loader.ts)的观察。重连期间收到的首页更新留到下次打开。
- Android [会话传输](../android/app/src/main/java/com/winlin926/dshcarry/engine/SessionTransport.kt)把页面地址与网络入口分开。切换到已验证的其他入口时，后台 Gecko 会话用该站点的 Cookie 打开受保护的 `/rc/session-transport`。核对电脑指纹后，内置扩展用一次性标识连接两个页面的消息端口，转发工作区请求和套接字。返回原入口时释放后台会话。旧版页面没有注册通道时沿用换页恢复，传输页加载失败时保留当前页面。
- [消息发送](../src/boot/prompt-delivery.ts)区分未发出和回执未知。离线时保留 DSH 原编辑器，恢复后不会自动发送。当前页面按对话限制重复提交，收不到匹配的回执时，用户核对后才能再次发送。限制随页面释放，不能跨进程去重。换线不会重放已发出的请求，进行中的上传仍可能中断。
- 返回列表最多保留一个停用的 Gecko 主会话两分钟，换电脑、删除、撤销和内存压力会释放它。App 暂停时用 Android Keystore 加密保存会话标识、可恢复纯文本草稿和阅读位置，最长一天。[本地恢复](../android/app/src/main/java/com/winlin926/dshcarry/ui/SessionCheckpoint.kt)与选路并行。验证电脑后可预览草稿，工作区就绪后优先用 DSH 的 `uiWorkspace.openSession` 打开已列出的会话，旧版可通过侧栏恢复。只向匹配会话的空输入框回填。手机不另存聊天历史。
- [自建服务器](self-host.md)通过电脑主动建立的 [WSS 隧道](../src/service-node.ts)转发请求。节点身份与主机身份的区别见[节点协议](public-node.md)。
- [文件预览](../src/workspace-preview.ts)校验真实路径、文件句柄和 48 MiB 上限。HTML 在沙箱中加载配套资源，额外文件由用户逐次批准，敏感路径始终禁止。

## 配置与恢复

| 所在位置 | 持久化内容 | 排查注意事项 |
| --- | --- | --- |
| 电脑端 `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`、`preferences.json`、`devices.json`、`public-nodes.json`、`service-nodes.json`、`inventory.json` | 未设 `DSH_HOME` 时以 `~/.dsh` 为根。不同配置名彼此独立，切错配置可能看起来像丢失配对 |
| 同一配置目录 | `vapid.json`、`push-subscriptions.json`、`boot-reports.jsonl` | 启动报告按大小裁剪。分享前仍要检查路径和地址，勿提交凭据、二维码或预览链接 |
| 自建服务器 `DATA_DIR` | `remote-server.sqlite`、`node-identity.json`、`pairing-key.json` | 一并保留身份、配对密钥和数据库，按部署指南做一致性备份 |
| 手机 | 浏览器或 GeckoView 的站点数据、客户端主机记录、线路缓存 | 清除站点数据可能需要重新配对。切换连接方式不能代替撤销授权 |

Android 无法解析电脑列表时会保留原数据并暂停写入。删除电脑时会清除该电脑的本地草稿和局域网凭据，保留其他电脑仍在使用的站点登录状态。

[构建配置](../tsdown.config.ts) · [Android 回归手册](android-regression.md) · [发布工作流](../.github/workflows/publish.yml)
