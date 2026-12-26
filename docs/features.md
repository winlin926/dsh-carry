# 能力与宿主接口对应

手机浏览器和 Android 客户端使用宿主提供的 Web 界面。DSH 负责会话、模型和工具执行，Carry 负责连接、授权及移动端增强。本文按能力列出接口。组件边界、请求路径、配对时序和测试入口见[技术架构](architecture.md)。

| 能力 | 宿主接口或服务 | 说明 |
|---|---|---|
| 认证网关 | `connection.authentication`（0.2.3+）/ `connection.authorizeIndex`（0.2.2） | 远程请求先过设备授权，再用插件内部凭据（0.2.3+ 注册内部 peer 会话；0.2.2 持有宿主 cookie，在启动、取首页及每 12 小时定时刷新时续期）转发给宿主 |
| 首页 | 宿主 `GET /` | 取回宿主 HTML，在宿主前端启动前注入 `/rc/boot.js` 并补齐 PWA 元数据。带版本标识的静态资源可单独缓存 |
| 主屏幕添加 | PWA manifest 与应用图标 | 网关和自建服务器提供手机浏览器将 DSH 页面添加到主屏幕所需的清单与图标；启动后网关打开宿主页面，自建服务器则按配对状态显示配对页、多机切换页或宿主页面 |
| 资源与接口 | 透明代理 | `/assets/*`、插件模块、API、WebSocket 全部转发；剔除 `set-cookie`、归一 `accept-encoding`、重写回环 `location` |
| 条件请求 | 宿主已发出的 `etag` | 原样透传；`304` 只补 `vary`，不加 `content-encoding`、不重复压缩，`range` 请求也不重压 |
| WebSocket 传输 | `ws`（`perMessageDeflate` + 隧道分片） | 手机与宿主两端默认启用压缩以加快长会话首屏（`websocketCompression: false` 可关掉）；外网隧道超长消息自动分片传输与重组，并按高低水位暂停/恢复流控；局域网直连同样支持流控与最多 64 KiB 的控制帧 |
| 扫码配对 | `PairingService`、`manage` | 首次批准只能在本机面板完成；外网入口先展示节点身份并按主机指纹双端确认；自建服务器认领票据要求设备持有证明（X25519 ECDH + HMAC-SHA256 或 Ed25519 签名） |
| 设备与撤销 | `devices.json`、网关注册表 | 撤销后立即断开该设备的在线连接与文件预览；旧公网授权在升级时显式标记为需重新配对；经临时外网入口配对的设备只留在内存中，Cookie 最长 24 小时，关闭入口即清理 |
| 局域网入口 | 网卡枚举 | 虚拟网卡 / 隧道地址排在最后，不可达地址不展示 |
| 外网入口 | 固定域名 + 节点发现 | 只接受 HTTPS origin；连通性检测校验 `kind`、`protocol` 与主机指纹，失败分类为不可达 / 非本机 / 证书域名错误 |
| 一键开启外网 | `tailscale funnel` / `cloudflared` 子进程 | 优先本机已装的 Tailscale（域名写入固定公网配置）；否则拉起 `cloudflared --protocol http2` 临时隧道并经代理注入；两者都没装时只返回可复制的 winget/brew 命令，不下载二进制 |
| 自建服务器 | `remote-server` + `/v1/tunnel` | Host 主动连出，隧道协议 v2（`hello.tunnelProtocol`）按主机与设备授权转发 HTTP/SSE/WebSocket，支持请求/响应/WS 高低水位流控与完整子协议协商；服务节点身份与主机身份分离 |
| 插件更新 | 官方插件管理器 | 仅本机面板检查与安装兼容正式版；重启要求由管理器结果决定 |
| 双线路重连 | 同源探测、WebRTC DataChannel | 在已授权页面协商直连并验证可达性。HTTP、WebSocket、SSE 使用当前线路，切换时恢复宿主连接。无公共 STUN/TURN 依赖 |
| 证书 | ACME HTTP-01、SakuraFrp 目录约定 | 并发操作复用同一申请；只写证书文件，签发和部署前复核域名与端口 |
| 本机管理 | `MANAGE_PATH`（本机 HTTP 或桌面 IPC） | 带 `REMOTE_MARK` 或内部网关 cookie 的转发请求一律拒绝；配对批准、添加/检测/切换/删除自建服务器与证书管理只允许本机 |
| 桌面面板 | `slots`（`settings.section`、`settings.section.icon`、`sidebar.footer.action`） | 官方侧栏底部按钮；宽屏双列、窄屏单列，不搬移宿主 DOM；随宿主语言切换中英文，手机端提供独立控制中心，管理操作仍由服务端校验 |
| 自动化 | 宿主界面与原生接口 | 手机直接使用宿主的自动化管理；插件不另设创建任务的桥接接口 |
| 手机文件预览 | `/rc/workspace-file` + 预览站点 | HTML 保留脚本交互，XML 和 SVG 等文档也使用沙箱。额外文件在原会话中集中确认。在支持 Service Worker 的 HTTPS 页面上，已打开的手机会话可以通过直连传输沙箱预览。普通文件发送前检查 48 MiB 上限 |
| boot 脚本 | `/rc/boot.js`（同源，非内联） | 本机文件链接、断线 / 撤销遮罩、boot 报告、拒绝浏览器翻译提示 |
| 自有页面 | `pages.ts` | 配对页、拒绝页沿用宿主 0.2.2 的设计 token（#FFFFFF / #0F1115 / 12px 圆角等），只让主操作使用固定的陶土橙 `#D97757` |

宿主提供聊天页面与主题。Carry 的 `mobile-gestures.ts` 处理侧栏滑动、文本选择和 Android 返回操作，`mobile-composer.ts` 为触控浏览器、PWA 和 Android 优化输入字号和点击区域，宽度不足时折叠次要操作。仅 App 使用附件面板，浏览器和 PWA 保留原生文件选择。修改相关逻辑时，请分别验证手机浏览器与 Android 客户端。
