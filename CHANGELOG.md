# 更新日志

## v1.5.0

### 中文

DSH Carry v1.5.0 新增了 Android 客户端后台切换线路、按电脑限制连接方式与离线优先秒回上次对话体验，重塑了零打扰的顶栏原地重连体验，优化了会话恢复、线路检测和插件列表加载速度，并修复了线路延迟显示、删除电脑时的登录状态及多项连接、缓存与交互稳定性问题。

#### 新增

- 新增了 Android 客户端后台切换线路功能，从 Wi-Fi 切到手机流量时可在原页面继续聊天。
- 新增了「仅使用局域网」和「仅使用公网」两种连接方式，可在 Android 客户端按电脑设置，也可在手机浏览器中按当前入口设置。
- 新增了离线优先的秒回上次对话体验：Android 客户端将热会话后台保留延长至 20 分钟并覆盖所有健康退出，冷启动时以设备本地加密末帧无白屏衔接、免等待直开已缓存 HTTPS 入口并后台挂接局域网，同时通过同源 IndexedDB 离线回填最近对话并在联网后无感同步实时状态（撤销、删除或清缓存时立即清空）。

#### 优化与变更

- Android 常驻通知用一行显示正在接收哪台电脑的提醒，展开后可点「停止接收」。
- 优化了 Android 客户端的会话恢复，20 分钟内重新打开同一台电脑时可复用原页面，需要重新加载时也能恢复原对话、纯文本草稿和阅读位置。
- 重塑了手机端切网与断线重连体验：正常切网在后台静默过渡；持续重连时由顶部导航栏标题原地平滑切换为连接状态，恢复后自动淡出，点按即可重试或按需展开统一连接气泡（支持重试与切至公网）；同步移除了 Android 会话页顶部横幅与冗余断网发送弹窗，并升级了居中的授权失效弹窗。
- 重新设计了 Android 的「设备」页。点电脑图片进入聊天，也可在会话中切换设备。网格和列表都支持扫码添加或手动输入地址。
- 可为每台电脑单独选择设备壁纸和波纹颜色，支持内置风景和本机相册照片。
- 精简了 Android 的「设置」页，顶部可直接切换外观。打开设置时不再测速，配对指南移至「添加设备」。
- 重新设计了手机端控制中心，集中显示电脑、当前线路和延迟。防休眠开关会立即响应，重新打开面板也能看到保存进度，失败后会恢复原值。
- 减少了手机端的重复提示。切换线路、改名和清缓存后可直接查看结果，Android 的可选更新不再打断聊天。
- 优化了手机端的线路检测，可并行对比各条线路的延迟并标记当前使用的线路，检测过程不会打断当前会话。
- 优化了 DSH 重启后首次加载插件列表的速度。
- 手机预览工作区文件时，浏览器可边接收边生成文件，减少大文件占用的 JavaScript 内存。WebRTC 直连也减少了上传、下载和聊天消息的重复复制。

#### 修复

- 修复了手机浏览器通知小图标和 iOS 主屏幕图标缺失的问题，并更新了旧版 Carry 图标的缓存地址。
- 修复了切换线路后，手机可能仍显示上一条线路延迟的问题。
- 修复了在 Android 客户端删除一台电脑时，同一域名下的其他电脑可能需要重新登录的问题。
- 修复了 Android 客户端在后台切网后下载文件、切换限定连接方式同步后台通知、网络卡顿时探测超时以及系统返回键处理的稳定性问题。
- 修复了手机端并发加载离线缓存、嵌套确认弹窗及连接气泡返回导航的边界问题。
- 修复了网关、中继与消息推送在主连接复核、连接提前关闭和流式传输取消时的稳定性问题。

#### 升级与兼容性

- 新增对 DSH `0.4.0-rc.2` 和 `0.4.1-alpha.1` 的支持，保留此前支持的版本。
- 建议同时更新电脑端插件和 Android 客户端，原有配对会保留；后台切换线路需要两端都更新至 v1.5.0。
- 旧版的「局域网优先」和「公网优先」会改为「自动选路」，可在「连接方式」中更改。

### English

DSH Carry v1.5.0 adds background route switching on Android, per-computer connection limits, and instant offline-first return to your last conversation, introduces a quiet in-place top-bar reconnect experience, improves chat recovery, route checks, and plugin list loading, and fixes stale route latency, sign-in loss when removing a computer, and connection, caching, and navigation stability issues.

#### Added

- Added background connection switching on Android so you can keep your chat open when moving from Wi-Fi to mobile data.
- Added “LAN only” and “Public only” connection modes: set them per computer in the Android app or for the current entry in a mobile browser.
- Added instant offline-first return to your last conversation: Android extends warm session retention to 20 minutes across healthy exits, bridges cold starts with an encrypted last-frame preview instead of a blank spinner, opens cached HTTPS entries immediately while attaching LAN in parallel, and hydrates recent chats from origin-scoped IndexedDB with seamless live sync once back online (cleared immediately on revocation, host removal, or cache clear).

#### Improvements and Changes

- The Android notification now shows which computer is sending alerts on one line. Expand it and tap “Stop receiving alerts” to turn them off.
- Improved chat recovery on Android so you can reuse the page when you reopen the same computer within 20 minutes, and restore the conversation, plain-text draft, and reading position when a reload is needed.
- Rebuilt the mobile network-switch and reconnect experience: normal switches stay silent in the background; sustained reconnects cross-fade the top-bar title in place into a quiet connection status that fades back once reconnected, with tap-to-retry or an on-demand popover to retry or switch to public access. Removed redundant Android session banners and offline-send popups, and refreshed the centered access-expired modal.
- Redesigned the Android Devices screen. Tap the computer image to open chat, switch devices from a session, or add a device by QR code or address in either grid or list view.
- Each computer can have its own wallpaper and ripple color. Choose a built-in scene or a photo on your phone.
- Simplified Android Settings with one-tap theme selection at the top. Opening Settings no longer checks route latency. The pairing guide is now in Add device.
- Redesigned the mobile control center to show the computer, active route and latency together. The keep-awake switch responds immediately, shows pending changes across panel reopens and rolls back if the computer rejects the change.
- Reduced duplicate prompts on mobile. Route changes, renames and cache clears now show results in place. Optional Android updates no longer interrupt chats.
- Improved mobile connection checks so you can compare latency across routes and see which one is active without leaving the chat.
- Improved the initial loading speed of the plugin list after DSH restarts.
- Mobile workspace previews now stream files into browser-managed storage to reduce JavaScript memory use. WebRTC transfers also make fewer copies of uploads, downloads, and chat messages.

#### Fixed

- Restored the notification badge and iOS Home Screen icon for mobile browsers and refreshed the cached Carry icon URLs.
- Fixed an issue where your phone could still show the previous route’s latency after switching connections.
- Fixed an issue where removing a computer on Android could sign you out of other computers sharing the same domain.
- Fixed Android stability issues with file downloads after background route switches, syncing background alerts when switching to LAN-only or Public-only modes, probe timeouts on stalled networks, and Back navigation.
- Fixed mobile edge cases in concurrent offline asset caching and Back navigation for nested confirmation dialogs and connection popovers.
- Fixed gateway, relay, and push-notification stability issues around browser connection checks, early socket closes, and cancelled streams.

#### Upgrade and Compatibility

- Added support for DSH `0.4.0-rc.2` and `0.4.1-alpha.1` while retaining support for earlier compatible versions.
- We recommend updating both the desktop plugin and Android app. Existing pairings are preserved. Background switching requires both ends on v1.5.0.
- “Prefer LAN” and “Prefer public” now default to “Automatic”. You can change this under “Connection mode”.

## v1.4.0

### 中文

DSH Carry v1.4.0 新增了 Android 客户端切换线路时的会话恢复和首选线路设置，优化了扫码配对、文件预览和局域网连接体验，并适配了 DSH 0.4.0-rc.1。

#### 新增

- 新增了线路切换时的会话恢复功能，在局域网和公网之间切换时，尽可能保留当前对话、输入草稿和阅读位置，减少切换后重新查找内容的麻烦。
- 新增了「首选线路」设置，可为每台电脑选择优先使用局域网或公网连接，首选线路不可用时会自动尝试其他线路。
- 新增了手机端网页文件访问确认功能，网页需要读取本地文件时，可查看文件列表并选择允许或拒绝。

#### 优化与变更

- 优化了外网连接状态提示，方便判断是尚未验证还是连接异常。
- 优化了局域网连接，自动检查电脑的多个网络地址，减少连接等待。
- 优化了手机端消息操作按钮布局，空间不足时自动收起次要操作。
- 优化了 Android 客户端局域网更新的进度提示，支持取消后重新尝试。

#### 修复

- 修复了点击任务或审批通知时，可能导致当前会话重新加载、草稿和阅读位置丢失的问题。
- 修复了手机横向滑动表格或代码块时，可能误触发侧栏手势的问题。
- 修复了清除网页缓存时，可能误删尚未上传文件的问题。
- 修复了删除公网配置后，电脑端无法正常切回局域网的问题。

#### 升级与兼容性

- 新增对 DSH 0.4.0-rc.1 的支持，继续兼容 DSH 0.2.x、0.3.x 和 0.4.0-alpha.1。
- 建议将电脑端插件和 Android 客户端一并升级至 v1.4.0，原有配对和配置将保留，无需重新扫码。
- 仅在面板提示「重启 DSH 后生效」时重启 DSH。
- 切换到未授权的新地址时，需要重新扫码配对。

### English

DSH Carry v1.4.0 adds conversation recovery when switching connections on Android, improves QR pairing and mobile file previews, and adds support for DSH 0.4.0-rc.1.

#### Added

- Added conversation recovery when switching between local and public connections on Android. The app tries to restore your conversation, unsent text, and reading position. If an upload is in progress or a draft or attachment might be lost, the app asks whether you want to switch.
- Added a preferred connection setting to each computer’s details page on Android. You can change it even when the computer is offline. If your preferred connection is unavailable, the app tries another one without changing your preference.
- Added a file access prompt for web pages previewed on mobile. When a page requests additional local files, you can review the list in the original conversation and allow access once or deny it.

#### Improvements and Changes

- Improved desktop connection messages to distinguish an unverified public address from a failed check. If the computer can’t verify the address yet, you can try connecting over cellular data or use the LAN QR code on the same Wi-Fi network.
- Improved local address selection on Android. The app checks multiple addresses in parallel and connects as soon as it finds one that’s reachable and authorized.
- Improved the layout of message actions on mobile. Buttons adapt to screen width and font size, with secondary actions grouped under “More actions” when space is limited.
- Improved progress messages for Android updates over the local network. The app shows when the computer is preparing the installer and displays download progress once the transfer starts. If you cancel, you can retry from the computer list.

#### Fixed

- Fixed an issue where tapping a task or approval notification for the same computer on Android could reload the conversation and lose your draft or reading position.
- Fixed an issue where scrolling sideways to the edge of a wide table or code block on mobile could trigger a sidebar gesture.
- Fixed an issue where clearing the web cache on Android could delete files selected for upload.
- Fixed an issue where removing the active public connection could leave the desktop plugin on the domain setup screen. The plugin now switches back to the local network without changing whether connections are enabled.

#### Upgrade and Compatibility

- Added support for DSH 0.4.0-rc.1 while retaining compatibility with previously supported versions of DSH 0.2.x, 0.3.x, and 0.4.0-alpha.1.
- We recommend updating both the desktop plugin and Android app to v1.4.0. Existing pairings and settings are preserved. Restart DSH only when the panel says “Restart DSH to apply”.
- Before switching connections, the Android app checks the computer’s identity and pairing authorization. If the new address isn’t authorized, the app keeps the current page open and prompts you to scan a QR code to pair.

## v1.3.5 — 2026-12-25

### 中文

DSH Carry v1.3.5 修复了手机与电脑处于同一局域网时仍长时间使用公网线路的问题，优化了 Android 客户端的启动体验和弱网下的连接稳定性。

#### 优化与变更

- 优化了局域网地址的选择顺序，电脑装有虚拟网卡或代理网卡时，优先尝试实际的局域网地址。
- 优化了 Android 客户端刷新连接线路的方式，连接 Wi-Fi 时优先通过局域网获取线路信息，减少公网响应较慢时的等待。
- 调整了「初始化耗时较长」的提示时机，减少网络较慢时过早出现提示的情况。
- 在 Android 客户端中选择「局域网优先」但仍使用公网线路时，控制中心会提示前往应用设置检查连接线路。

#### 修复

- 修复了公网线路探测或局域网直连意外断开后，手机可能长时间无法自动切回局域网的问题。
- 修复了通过 HTTPS 访问时，页面预加载失败可能导致会话无法打开的问题。
- 修复了 Android 客户端升级后首次启动或手动重连时，可能误用公网线路的问题。
- 修复了 Android 客户端的启动画面可能遮挡配对页面或反向代理错误页面的问题。
- 修复了 Android 启动画面未跟随应用内深浅色设置的问题。
- 修复了 v1.3.4 之前的 Android 客户端无法在控制中心清除资源缓存的问题。

#### 升级与兼容性

- 更新电脑端插件后，仅在面板提示「重启 DSH 后生效」时重启 DSH。原有配对和配置将保留，无需重新扫码。
- 建议将电脑端插件和 Android 客户端一并升级至 v1.3.5，以获得完整的连接和启动优化。
- 自建服务器：旧版电脑端插件首次向新版自建中继注册时若只看到通用的 HTTP 426，请更新电脑端插件后重试；已有有效凭据可继续使用，手机端无需处理。

### English

DSH Carry v1.3.5 fixes an issue where phones could remain on a public route even when connected to the same LAN as the computer. It also improves Android startup and connection stability on slower networks.

#### Improvements and Changes

- Improved LAN address selection to prioritize physical network adapters over virtual or proxy adapters.
- Improved how the Android app refreshes connection routes on Wi-Fi. It now checks the LAN first to reduce delays when public connections are slow.
- Adjusted the timing of the slow initialization warning to avoid premature notifications on slower networks.
- Added a reminder in the Android Control Center to check the app’s connection settings when “Prefer LAN” is selected but a public route is still in use.

#### Fixed

- Fixed an issue where a public route check or an unexpected LAN disconnection could prevent the phone from switching back to a direct LAN connection for an extended period.
- Fixed an issue where a failed page preload over HTTPS could prevent conversations from opening.
- Fixed an issue where the Android app could incorrectly fall back to a public route on the first launch after an update or during a manual reconnect.
- Fixed an issue where the Android launch screen could obscure pairing or reverse proxy error pages.
- Fixed an issue where the Android launch screen did not follow the app’s light or dark theme setting.
- Restored the ability to clear cached assets from the Control Center in Android app versions earlier than v1.3.4.

#### Upgrade and Compatibility

- After updating the desktop plugin, restart DSH only when the panel says “Restart DSH to apply”. Existing pairings and settings are preserved.
- We recommend updating both the desktop plugin and Android app to v1.3.5 to benefit from all connection and startup improvements.
- Self-hosted relays: if an older desktop plugin only shows a generic HTTP 426 when first registering with a newer relay, update the desktop plugin and retry. Existing valid credentials keep working, and phones need no action.

## v1.3.4 — 2026-12-25

DSH Carry v1.3.4 加快了手机端再次打开会话的速度，优化了 Android 客户端的启动体验和自建服务器的传输效率，并新增了保留配对信息的缓存清理功能。

### 新增

- 手机网页版控制中心新增了「清除资源缓存」功能。Android 客户端也可在设置中清理网页资源缓存，清理后无需重新扫码配对。

### 优化与变更

- 优化了手机端的资源加载方式，再次打开会话时可直接复用未更新的插件和静态资源，减少重复下载。
- 加快了 Android 客户端的启动和自动连接速度，减少从打开应用到进入会话的等待时间。
- 优化了自建服务器和局域网直连的数据传输方式，减少网络流量和电脑端的带宽占用。
- 优化了手机端长对话的显示性能，减少 AI 持续输出时的卡顿。
- 降低了局域网直连稳定时的公网线路探测频率，减少手机和电脑在空闲时的资源消耗。

### 修复

- 修复了分批加载的插件资源缓存可能互相覆盖，导致再次打开会话时需要重复下载的问题。

### 升级与兼容性

- 更新电脑端插件后请重启 DSH。原有配对和配置将保留，无需重新扫码。
- 兼容旧版自建服务器。建议将自建服务器和 Android 客户端一并升级至 v1.3.4，以获得完整的传输和启动优化。

## v1.3.3 — 2026-12-25

优化了 Android App 的更新体验，支持后台下载和断点续传，修复了部分机型更新失败的问题。

## v1.3.2 — 2026-12-25

优化了 Linux 下的外网访问提示和部分交互细节，补充了远程服务器接入指南。

## v1.3.1 — 2026-12-25

优化了部分界面细节，更新了项目文档。

## v1.3.0 — 2026-12-25

DSH Carry v1.3.0 首次推出 Android 客户端。手机端新增了侧栏滑动手势和线路记忆功能，优化了切换网络后的重连流程，并适配了 DSH 0.4.0-alpha.1。

### Android 客户端

- 支持扫码或手动输入地址添加多台电脑，启动时可自动连接常用电脑。连接 Wi-Fi 时，优先尝试上次保存的局域网地址。
- 可在应用内继续电脑上的 DSH 会话。点击输入框旁的「＋」即可拍照、从相册选择图片或上传文件。
- 支持后台通知，锁屏后也能收到工具审批、AI 提问和任务完成提醒。
- 按系统返回键可逐层收起键盘、菜单和侧栏，输入草稿会保留。在已加载的对话主界面连按两次返回键，可回到主机列表。
- 支持在应用内检查和原地安装更新。电脑端插件升级时自动联动提醒，局域网下优先通过电脑中转加速下载并校验签名，失败自动回退 GitHub。
- 新增了设置页面，支持切换外观模式、清理网页缓存、测试和切换连接线路。

### 新增

- 新增了手机端侧栏滑动手势，在对话页面左右滑动即可展开或收起左右侧栏。
- 新增了手机端工作区目录选择器，可直接浏览电脑目录、切换盘符、输入路径或新建文件夹。
- 新增了线路记忆功能，分别记录 Wi-Fi 和移动网络下最近连接成功的线路，减少下次连接时的等待。
- 新增了 Android 客户端下载入口。可在电脑端选择 GitHub 直连或局域网下载，也可在Android浏览器的控制中心下载安装包。
- 新增了手机端插件版本显示和 GitHub 项目入口，打开控制中心即可查看。

### 优化与变更

- 重新设计了 DSH Carry 的 Logo，统一了各端的应用图标。
- 优化了电脑端「连接与设备」和「外网访问」面板，方便查看设备的连接线路、最近活跃时间和各条外网线路的状态。
- 优化了手机端的资源加载方式，再次打开会话时可复用已缓存的插件文件，减少重复下载。
- 优化了切换网络后的重连流程，优先恢复当前会话，再恢复其他连接。
- 优化了自建服务器的配对确认流程。确认结果未送达时，电脑会在重连后重新发送。
- 加强了工作区文件预览对 Windows 浏览器和云服务凭据目录的保护。

### 修复

- 修复了扫码配对时电脑已收到请求，但手机因等待超时而无法继续配对的问题。
- 修复了选择「公网优先」后，响应较慢但仍可用的公网线路可能被误判为断线的问题。
- 修复了切换外网通道失败后，已断开的原通道仍可能显示为已就绪的问题。
- 修复了通过自建服务器连接时，心跳正常的会话也可能在空闲两分钟后断开的问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@1.3.0
```

- 更新电脑端插件后请重启 DSH。已配对的浏览器和主屏幕快捷方式可继续使用，无需重新扫码。
- Android 客户端支持 Android 8.0 及以上的 `arm64-v8a` 设备。首次使用时，请用客户端扫描电脑端「连接与设备」中的配对码，并在电脑上确认。
- DSH `0.2.x` 从 `0.2.2-rc.1` 起支持，要求 Node.js `>=24.9.0`。DSH `0.3.x` 和 `0.4.0-alpha.1` 要求 Node.js `^24.22.3 || >=26.13.1`。

## v1.2.2 — 2026-12-17

更新了插件简介，并统一了界面、配对提示与说明文档中的名称表述。

## v1.2.1 — 2026-12-17

修复了手机端启动页鲸鱼图标加载偏慢、与文字不同步的问题。

## v1.2.0 — 2026-12-16

新增了电脑防休眠和连接状态记忆功能，优化了电脑端配对流程和手机端控制中心，并修复了重复推送和外网线路切换失败后断连的问题。

### 新增

- 新增了「电脑防休眠」开关，可在电脑和手机上同步设置，支持 macOS、Windows 和 Linux。
- 新增了连接状态记忆功能，重启 DSH 后会恢复上次开启或关闭远程连接的状态。

### 优化与变更

- 优化了电脑端远程控制面板的浅色主题，增加了扫码配对引导动画，并优先显示最近活跃的在线设备。
- 优化了手机端控制中心的布局，按功能分组显示常用开关和线路状态。
- 优化了配对确认弹窗，打开时不再默认选中「允许连接」。按 Esc 或点击「稍后处理」即可暂缓确认。
- 优化了自建服务器重连后的同步，自动更新待确认的配对请求和已撤销的设备授权。设备名称最长支持 64 个中文字符。
- 优化了解除配对失败、证书异常和更新检查失败时的提示，方便查看原因并重试。
- 适配了 DSH `0.3.0-rc.3`，支持默认启用的自动电脑操作和新增的提问截止时间。

### 修复

- 修复了手机等待电脑确认配对时，刷新页面会丢失配对进度的问题。
- 修复了手机亮屏且页面位于前台时，仍会重复收到系统通知的问题。
- 修复了浏览器或省电模式限制屏幕常亮时，开关仍显示已开启的问题。
- 修复了切换外网线路失败时，原有连接可能中断的问题。
- 修复了自建服务器重置主机后，旧连接未及时断开的问题。
- 修复了 Android 浏览器取消添加到主屏幕后，页面仍显示失效按钮的问题。
- 修复了英文界面中部分提示仍显示中文的问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@1.2.0
```

- 与 `v1.1.0` 的自建服务器协议兼容。升级后保留设备授权、配对记录和配置，更新插件后请重启 DSH。
- DSH `0.2.x` 从 `0.2.2-rc.1` 起支持，要求 Node.js `>=24.9.0`。DSH `0.3.x` 要求 Node.js `^24.22.3 || >=26.13.1`。

## v1.1.0 — 2026-12-14

自建服务器升级到隧道协议 v2 并加入配对持有证明与弱网流控，同时增强局域网直连、插件更新和公网接入的稳定性。

### 优化与变更

- 适配 DSH `0.3.0-rc.1` 与 `0.3.0-rc.2`，继续兼容 `0.2.2-rc.1` 及以上版本。
- 优化了电脑端远程控制面板的布局与交互。
- 优化了公网测速、弱网刷新与后台配对提醒。
- 优化了自建服务器隧道协议（v2）：HTTP 请求/响应与 WebSocket 增加高低水位流控，转发完整 WebSocket 子协议列表并忽略重复确认帧；HTTP 长响应改为空闲超时，持续有输出时不再被固定 120 秒上限中断。
- 优化了局域网直连的流控与保活：大文件或长输出在手机读取变慢时自动暂停/恢复，拥塞时不再误判掉线；直连响应头支持 16–64 KiB，超限时给出明确错误，协议版本不兼容时提示并停止重试。
- 优化了插件更新检查与安装的超时处理：插件管理器 20 秒无响应时给出明确提示，安装结果不确定时不再重复探测。
- 优化了配对与启动报告限流：配对请求按票据计数，启动报告按主机或设备身份计数，并保留全局防护，避免共享出口 IP 下正常请求互相误伤。
- 优化了普通 HTTP 页面的待确认提醒：页面标题徽标与轻提示音改由启动脚本统一驱动，切换开关即时生效，也不会覆盖宿主设置的标题。
- 优化了自建服务器 `/hosts` 页面体验：网络请求增加 10 秒超时并在失败后自动重排轮询，切回页面时未配对状态也会重新探测，轮询刷新保留指纹展开与键盘焦点，弹窗支持焦点循环、Esc 关闭与背景 inert。
- 优化了自建服务器对异常隧道帧的容错：单个格式错误的帧会被丢弃并记录，不再立即断开重连；超过负载上限的帧仍会断开。
- 优化了切换出站代理时的连接平滑过渡，旧代理会保留一段时间供在途请求完成；同时简化断线恢复流程，移除已废弃的旧版局域网回退跳转。

### 修复

- 修复了自建服务器配对可被已知设备 ID 与公钥冒领的安全问题：认领票据现在必须提交设备持有证明（X25519 ECDH + HMAC-SHA256 或 Ed25519 签名），自建服务器在消费票据前完成校验。
- 修复了自建服务器在等待 WebSocket 升级确认期间，客户端异常断连（如 RST）可能导致进程崩溃的问题。
- 修复了自建服务器转发请求与 WebSocket 升级时携带自身 `dsh_session` 会话 Cookie 的问题，现仅保留其它 Cookie。
- 修复了自建服务器长响应超过 4 MiB 即被强制中断的问题，改为高低水位流控暂停/恢复并保留 64 MiB 防御上限；持续收到响应块时不会再被固定 120 秒计时中断。
- 修复了自建服务器重复显式配对票据未报错、终态配对记录与已用票据长期残留，以及限流记录无上限增长的问题。
- 修复了自建服务器在信任反向代理时取错客户端 IP 的问题，`X-Forwarded-For` 改为取最右侧地址并在非法时回退到连接地址。
- 修复了 IPv6 / HTTPS 宿主连接、线路延迟显示、手机后台通知及中文输入法选词等问题。
- 修复了关闭消息推送失败时本地推送状态被提前清除、导致无法重试的问题，现仅在电脑端撤销成功后清理本地订阅。
- 修复了解除当前设备配对时授权文件保存失败仍返回成功的问题，现保存成功后才断开连接，失败时保持原配对并提示重试。
- 修复了自建服务器身份校验问题：协议 1 节点的 `hostId`/`fingerprint` 发生变化时会拦截并等待用户确认，不会静默覆盖；节点发现遇重定向或非 200 响应时会及时释放响应体。
- 修复了电脑返回非 JSON 或异常格式响应时提示不清晰的问题，现统一转换为本地化连接失败提示。
- 修复了服务节点凭据文件损坏或版本不兼容时被静默清空的问题，现明确报错并保留原文件。
- 修复了 Tailscale Funnel 管理问题：取消一键开启外网时仅关闭本次新创建且仍指向本机的 Funnel，不会关闭其他服务或启动前已有的 Funnel，也不会关闭已改指向其它服务的 Funnel。
- 修复了手机消息推送端点校验问题：拒绝解析到内网、回环、链路本地或保留地址的推送地址，并禁止推送请求跟随重定向。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@1.1.0
```

- **宿主版本**：DSH `0.2.x` 要求 Node.js `>=24.9.0`，DSH `0.3.x` 要求 Node.js `^24.22.3 || >=26.13.1`。
- 更新插件后请重启 DSH；已保存的设备授权与设置继续保留，无需重新扫码。
- **自建服务器用户**：请将插件与 `remote-server` 同步升级到 `1.1.0` 并重启 / 重建容器；自建服务器隧道协议已升级为 v2，旧版插件或旧版 `remote-server` 将无法互通（会提示协议不兼容或连接失败）。现有数据卷、节点指纹与配对记录继续保留。
- **自建服务器备份**：数据卷新增 `pairing-key.json`（用于校验配对持有证明的自建服务器 X25519 密钥），请与 `node-identity.json`、`remote-server.sqlite` 一起备份，勿提交到 Git 或公开备份。

## v1.0.0 — 2026-12-10

电脑与手机端控制面板全面改版，新增手机后台消息提醒、外网线路测速与多自定义域名切换，并进一步收紧了手机端权限与文件预览安全。

### 新增

- 新增了手机端专属控制中心，支持查看当前线路与延迟、切换局域网或公网优先、开启防息屏，以及单独修改本机名称和解除配对。
- 新增了手机消息提醒，离开页面或锁屏时可接收待审批、AI 提问与长任务完成通知，电脑端处理后自动撤回（需使用 HTTPS 入口，支持 iOS「添加到主屏幕」与支持推送服务的浏览器）。
- 新增了外网延迟测速与多自定义域名管理，支持保存多条自定义域名并一键切换最快线路。
- 新增了自定义本机转发端口，按配置独立保存，避免桌面版与 `dsh web` 同时开启外网时端口冲突。
- 新增了电脑名称自定义，点击面板顶部名称即可修改，便于多台电脑区分。

### 优化与变更

- 重构了电脑端远程控制面板为「连接与设备」与「外网访问」两栏精简布局，二维码、设备状态与各类外网方式更清晰。
- 收紧了手机端操作权限，关闭连接、修改代理与端口、管理域名及撤销其他设备等操作仅限电脑本机执行。
- 加强了工作区文件预览保护，自动拦截 `.env`、私钥与凭据目录，并支持分段加载以提升大文件和音视频预览体验。
- 优化了自建服务器的 `/hosts` 界面体验与多机切换稳定性。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@1.0.0
```

- **宿主版本**：要求 Node.js `>=24.9.0`，DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2` 与 `0.2.3` 系列）。
- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已保存的设备授权、自定义域名与设置继续保留，无需重新扫码。
- **自建服务器用户**：建议同步升级并重启 `remote-server` 到 `1.0.0`，保留现有数据卷即可沿用节点身份与配对记录。

## v0.11.1 — 2026-12-06

### 优化与变更

- 新增对 DSH `0.2.3-alpha.4` 预览版的兼容支持，同时继续稳定支持 DSH `0.2.2` 与 `0.2.3` 系列版本。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.11.1
```

## v0.11.0 — 2026-12-03

### 新增

- 在支持此功能的手机浏览器中打开 DSH 远程页面，从菜单选「添加到主屏幕」。下次直接点主屏幕上的 DSH 图标就能打开。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.11.0
```

- **宿主版本**：要求 Node.js `>=24.9.0`，DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2` 与 `0.2.3` 系列）。
- 更新插件后需重启 DSH；已保存的设备授权与设置继续保留，无需重新扫码。
- **自建服务器用户**：要从自建服务器配对页或 `/hosts` 添加到主屏幕，需将 `remote-server` 升级到 `0.11.0` 并重建容器；图标启动时打开自建服务器首页，显示页面取决于设备配对和绑定状态；现有节点数据与配对记录保留。

## v0.10.1 — 2026-12-01

新增了 AI 快速上手指南，手动切线现在会立即生效，并修复了电脑端延迟显示不准的问题。

### 新增

- 新增了 AI 快速上手指南，可交给 AI 一步步帮你配好。

### 优化与变更

- 优化了手动切换线路偏好，目标线路可用时立即生效。

### 修复

- 修复了电脑端直连与自建服务器延迟固定显示 1 ms 的问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.10.1
```

- **宿主版本**：要求 Node.js `>=24.9.0`，DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2` 与 `0.2.3` 系列）。
- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已保存的设备授权与设置继续保留。
- **自建服务器用户**：从 `v0.10.0` 升级无需更新 `remote-server`，沿用现有节点即可。

## v0.10.0 — 2026-12-01

手机切后台再回来更无感、局域网直连更流畅，新增实时延迟显示与自建服务器多机切换中心，并提升了连接稳定性。

### 新增

- 新增了自建服务器多机切换中心（`/hosts`），一部手机可一键切换多台电脑。
- 新增了在线设备实时延迟显示（电脑端与手机「远程控制」页可见，不打扰聊天界面）。

### 优化与变更

- 优化了手机切后台后的无感恢复与局域网直连流畅度。
- 优化了电脑端控制面板的交互细节。

### 修复

- 修复了自建服务器在长任务、大文件上传与多电脑切换时的断连与互扰问题。
- 修复了设备名额误算、自建服务器二维码刷新与节点删除残留的问题。
- 修复了若干弹窗交互与英文界面文案问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.10.0
```

- **宿主版本**：要求 Node.js `>=24.9.0`，DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2` 与 `0.2.3` 系列）。
- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已保存的设备授权与设置继续保留。
- **自建服务器用户**：建议同步升级并重启 `remote-server`，以启用多机切换中心与稳定性修复。

## v0.9.0 — 2026-11-30

电脑端控制面板焕新为统一布局并支持局域网扫码换址，同时适配最新 DSH 0.2.3 预览版，大幅提升了公网接入、自建服务器与手机断线恢复的稳定性。

### 新增

- 新增了局域网扫码换址功能：电脑同时连接多个网络时，点击「手机扫不开？换一个地址」即可直接切换主二维码和配对链接。
- 新增了对 DSH `0.2.3-alpha.3` 及后续版本的兼容支持（继续向下兼容 `0.2.2` 系列）。

### 优化与变更

- 优化了电脑端控制面板视觉与交互：合并为统一整体面板、已授权设备列表支持定高内部滚动、「线路偏好」改为更顺手的分段切换按钮，并将零散的小字说明收纳为悬停提示图标。
- 优化了手机端打开速度：缩短启动页就绪后的过渡停留时间，扫码或再次打开进入聊天页更跟手。
- 优化了手机断线重连提示：区分离线、正在重连与刷新状态，并在恢复连接后提醒核对刚发送的消息或工具审批结果。
- 优化了电脑端后台刷新效率：状态未变化时不再重复刷新界面和反复读取证书文件，日常挂机更省资源。
- 优化了自建服务器弱网传输：单台手机下载大文件或接收长输出时，不再拖慢同一自建服务器上其他设备的对话与审批。

### 修复

- 修复了选择过自建服务器后再点「一键开启外网」可能端口对不上的问题，并支持在开启过程中随时取消或失败自动恢复原有局域网连接。
- 修复了临时公网意外断开后界面仍显示「已就绪」，以及关闭临时公网时误提示「设备授权保留」的问题。
- 修复了 Tailscale Funnel 权限提示配置写法有误的问题，现正确引导在 `nodeAttrs` 中添加 `"attr": ["funnel"]`。
- 修复了手机扫码打开配对页后，短暂断网下拉刷新导致原二维码提前失效的问题。
- 修复了自建服务器撤销一台电脑上的手机授权时，可能误断开同一手机到其他电脑连接的问题。
- 修复了手机断线重连时点击「重试」未真正发起重连，以及 HTML 预览弹窗被浏览器拦截时顶掉当前聊天页的问题。
- 修复了保存公网设置遇到错误时，可能只生效一半设置的问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.9.0
```

- **宿主版本**：要求 Node.js `>=24.9.0`，DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2` 与 `0.2.3` 系列）。
- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已保存的长期设备授权、自建服务器和设置继续保留，无需重新扫码（临时外网入口关闭或重启后需重新扫码）。
- **自建服务器用户**：建议同步更新并重启 `remote-server`，以获得按电脑精准撤销与弱网流控修复；保留现有数据卷即可沿用节点身份与配对记录，隧道协议保持向下兼容。

## v0.8.0 — 2026-11-28

电脑端控制面板改版为双页签布局，新增免域名、免服务器的「一键开启外网」，并补齐常见公网接入命令与中英文教程。

### 新增

- 新增了「一键开启外网」：没有自己的域名或服务器也能从外网连接；优先复用电脑已登录的 Tailscale 固定地址，未配置时自动拉起临时外网入口（关闭或重启后自动失效），两者均未安装时提供安装命令一键复制。
- 新增了「常用反代 / 隧道接入命令」一键复制区：内置 SSH 反向隧道、Cloudflare Tunnel 与 Tailscale 常用转发命令，直接在电脑终端运行即可，插件不保存任何服务器密钥或凭据。
- 新增了完整的中英文公网接入教程与新版面板截图说明：覆盖 Cloudflare Tunnel、Tailscale（含手机代理工具共存说明）、Caddy + VPS 与 SakuraFrp 等常用方式。

### 优化与变更

- 优化了电脑端界面结构：顶部精简为「连接与设备」与「网络与公网」两个页签，首屏同时呈现二维码与开关、已授权设备、公网状态摘要及本机版本信息，设置入口更集中。
- 优化了自定义域名、证书与代理收纳：自定义域名支持各类反代与隧道转发；本机证书默认折叠收起（需要处理时自动展开），电脑出站代理收纳至页签底部。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.8.0
```

- **宿主版本**：要求 DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2` 与 `0.2.3` 系列）。
- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已配对手机、自建服务器与既有设置继续保留，无需重新扫码。
- **自建服务器用户**：本版本无需升级 `remote-server`，沿用现有节点即可。

## v0.7.2 — 2026-11-28

适配 DSH 0.2.3-alpha.1 / 0.2.3-alpha.2（兼容 0.2.2），修复了自建服务器大消息传输断连、配对通知丢失与自建服务器切换残留等问题，并完善了手机端面板体验与中英文双语支持。

### 新增

- 新增了客户端面板完整的英文文案支持，主连接卡片、自建服务器、设备管理、连接设置与插件更新均可随 DSH 界面语言动态切换。

### 优化与变更

- 优化了手机端面板展示：远端会话不再接收配对二维码与链接；手机端隐藏扫码区、多网卡地址、自建服务器管理及开机自启开关，改为只读连接摘要卡。
- 优化了自建服务器设置体验：设置摘要直接显示当前节点地址，不再误报"域名未配置"；未配置固定网关域名时将网关相关设置收纳至折叠区。
- 优化了远端管理权限：禁止通过手机等非本机会话调用添加、检测、切换或删除自建服务器等仅限本机的操作。
- 优化了宿主版本兼容：适配 DSH `0.2.3-alpha.1` 与 `0.2.3-alpha.2` 的连接认证与路由准入接口，并统一顶层 `engines.dsh` 与 `dsh.engines.dsh` 范围，在保留 DSH `0.2.2` 兼容的同时覆盖 `0.2.3` 系列与插件市场校验。
- 优化了内部架构与工程质量（无外部行为变化）：模块拆分、CI 接入 Biome 校验与 Docker 冒烟测试。

### 修复

- 修复了经由自建服务器传输超长 WebSocket 大消息时直接断连的问题，现会在两端自动分片传输并安全重组。
- 修复了自建服务器配对双方先后批准时可能漏发或重复发送完成通知的问题，确保精确投递一次。
- 修复了首次使用自建服务器或外网入口尚未可达时本机面板不显示自建服务器管理区的问题。
- 修复了侧边栏配对审批弹窗未处理自建服务器配对请求的问题，现可在侧边栏直接审批或拒绝。
- 修复了存在待确认的自建服务器配对时刷新二维码未暂停的问题。
- 修复了设置面板「在浏览器打开」按钮使用裸地址而非带令牌完整链接的问题。
- 修复了保存固定域名时隐式切换至公网模式的问题，现仅保存域名配置。
- 修复了切换至自建服务器时残留旧网关自定义域名，以及仍误检查网关域名或证书的问题。
- 修复了删除当前使用的网关节点时未停止外网连接并清理域名的问题。
- 修复了切换回局域网模式或停用连接时未清理 `lanTls` 状态的问题。
- 修复了 `remote-server` Docker 构建遗漏 `src/remote/node-api.ts` 导致镜像编译失败的问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.7.2
```

- **宿主版本**：要求 DSH `>=0.2.2-rc.1 <0.3.0-0`（已兼容 `0.2.2`、`0.2.3-alpha.1` 与 `0.2.3-alpha.2`）。
- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已配对手机、自建服务器记录与既有设置继续保留，无需重新扫码。
- **自建服务器用户**：请同步升级并重启 `remote-server`，以获得大消息分片重组与配对通知精确投递修复。

## v0.7.1 — 2026-11-25

围绕手机端配对交互、WebRTC 直连文件传输与自建服务器重连体验进行打磨与修复。

### 优化与变更

- 优化了配对与线路检测请求：手机端停止无意义轮询电脑审批状态（电脑端保留实时提醒），同源写入短时间内复用已通过的线路检测并在切网后重检。
- 优化了 WebRTC 直连文件传输与打开体验：分块传输并在拥堵时流控，打开普通文件立即显示进度并支持单独取消，不中断聊天连接。
- 优化了手机切回前台与启动引导：等待重试的会话可在原页面继续重连并在就绪后收起提示；回访或开启「减少动态效果」时就绪即收起启动页。
- 优化了文档与诊断摘要：中英文 README 改由同 Wi-Fi 三步配对入门引导，连接诊断摘要分别记录入口与会话线路且不含地址、凭据或设备标识。

### 修复

- 修复了手机系统时钟与服务端不一致时，有效配对请求被提前判为过期的问题。
- 修复了自建服务器首次读取配置遇短暂断网需重新扫码的问题，现支持在原页面重试。
- 修复了自建服务器配对页误判主机公钥以及断网、二维码失效和拒绝原因提示不清晰的问题。
- 修复了自建服务器设备授权失效后手机仍反复重连的问题，现直接引导回电脑端重新扫码。
- 修复了浏览器拦截弹窗时连续打开文件导致预览与下载数据累积的问题，现仅保留最近一份预览。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.7.1
```

- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已配对手机与设置保持不变。
- **自建服务器用户**：请同步升级并重启 `remote-server`。

## v0.7.0 — 2026-11-20

推出统一单二维码入口与局域网/公网双线路自动切换能力，跨网络切换后无需重新扫码或重复审批。

### 新增

- 新增了统一单二维码配对入口：局域网与公网共用二维码并自动选路，首次外网配对时核对主机指纹。
- 新增了局域网 WebRTC 直连与双线路自动切换：外网访问且同处局域网时自动建立直连，支持「局域网优先 / 公网优先」切换。
- 新增了基于直连的聊天、文件传输与 Service Worker HTML 预览：公网短暂中断时可通过既有直连继续使用（需 HTTPS 支持 Service Worker）。
- 新增了自建服务器双线路支持，并在已授权设备列表展示当前在线线路。

### 优化与变更

- 优化了重连与操作反馈提示：手机端改为顶部小号 Wi-Fi 图标加单行透明提示并跟随深浅主题；电脑端「已复制」「已刷新」就地显示在按钮旁。

### 修复

- 修复了公网断开后旧版易卡在回退阶段的问题，现提前校验备用直连通道。
- 修复了自建服务器多电脑接入时请求串发的问题，现严格隔离并仅转发至配对主机。
- 修复了电脑与节点断连期间漏掉设备撤销通知的问题，重连后自动补发。
- 修复了授权失效后仍显示「重新连接」反复刷新的问题，现提示回电脑端重新扫码。
- 修复了插件更新报错大段文本挤占面板的问题，现精简为单行主要原因提示。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.7.0
```

- 也可直接在 DSH 插件页更新，更新后需重启 DSH 宿主；已配对手机与设置保持不变。
- **自建服务器用户**：请同步升级并重启 `remote-server`。

## v0.6.5 — 2026-11-19

修正手机端启动页跟随系统切换明暗主题时的配色同步问题。

### 修复

- 修复了手机端启动页在系统切换深浅模式后仍显示原配色的问题；选择「跟随系统」时背景、鲸鱼图标、文字与进度条同步切换，也支持在启动页手动选择「亮色」或「暗色」。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.6.5
```

- 也可在 DSH 插件页更新，更新后请重启 DSH 宿主；已配对手机、自建服务器和既有设置无需变动。

## v0.6.4 — 2026-11-18

提升外网入口状态检测的抗抖动能力，减少误报「证书或域名错误」。

### 修复

- 修复了外网入口实际可用时面板偶发误报「外网入口的证书或域名错误」的问题，现仅在证书确实异常时提示。
- 修复了网络短暂抖动即触发故障提示的问题，改为连续两次检测失败后才提示异常。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.6.4
```

- 也可在 DSH 插件页更新，更新后请重启 DSH 宿主；已配对手机、自建服务器和既有设置无需变动。

## v0.6.3 — 2026-11-18

重做手机端启动界面与中英文仓库说明，直观展示加载进度与故障恢复入口。

### 新增

- 新增了手机端冷启动进度页：沿用与电脑端一致的黑白主题并跟随系统明暗，实时显示当前加载阶段与已加载模块数量，启动完成后淡出不遮挡操作。

### 优化与变更

- 优化了启动失败反馈：替换旧版底部单行小字提示，加载失败时明确给出原因并提供重新加载按钮。
- 优化了中英文 README 文档结构，重写安装、快速开始与核心功能说明。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.6.3
```

- 也可在 DSH 插件页更新，更新后请重启 DSH 宿主；内部运行标识保持不变，升级无需重新配对或重建自建服务器。

## v0.6.2 — 2026-11-17

补齐插件在 DSH 插件列表中的专属图标与中英文名称展示。

### 新增

- 新增了插件自带图标资源及本地化名称配置：中文环境显示「远程控制（dsh-carry）」，英文环境显示「Remote Control (dsh-carry)」。

### 优化与变更

- 版本号升级至 `0.6.2`，插件通信能力、节点协议与界面行为与 `0.6.1` 保持完全一致。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.6.2
```

- 更新后重启 DSH 宿主即可在插件页看到图标与显示名，既有配对无需重新扫码。

## v0.6.1 — 2026-11-17

将公开名称、npm 包与 GitHub 仓库统一更名为 `dsh-carry`，核心功能与 `0.6.0` 保持一致。

### 优化与变更

- 统一将 npm 包名（`@winlin926/dsh-carry`）、GitHub 仓库及插件市场条目更名为 `dsh-carry`；旧包 `@winlin926/dsh-remote-connect` 在 npm 标记为弃用，已安装电脑不受影响。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> remove @winlin926/dsh-remote-connect
dsh plugin --profile <profile> add @winlin926/dsh-carry@0.6.1
```

- 新旧包不能同时安装在同一个 DSH profile 内：请按「移除旧包 → 安装新包 → 重启宿主」顺序迁移。
- 内部运行时标识保持兼容，迁移后已配对手机、自建服务器和既有设置继续有效，无需重新扫码或重建节点。

## v0.6.0 — 2026-11-16

推出「自建服务器」管理机制与可自行部署的 `remote-server` 服务，适配 DSH `0.2.2`，需 Node.js `24.9+`。

### 新增

- 新增了自建服务器地址接入与探测：填入 HTTPS 节点地址后，由插件自动识别节点类型与连通性。
- 新增了双向主机指纹核对机制：手机与电脑在外网配对时分别确认同一主机指纹后方完成授权。
- 新增了可自建部署的 `remote-server` 服务：电脑无需开放入站端口，一台服务器可服务多台电脑。
- 新增了局域网入口域名证书管理与启动自检，以及公网断开时校验主机身份后自动回退局域网的能力。
- 新增了面板内插件更新检查能力，并调用 DSH 插件管理器执行升级。

### 优化与变更

- 调整了公网接入方式并移除 6 位连接密码机制：以「添加自建服务器」替代旧版「域名 + 转发 + 6 位密码」配置，消除密码泄露即开放配对的安全风险。

### 修复

- 修复了公网检测未区分节点身份与电脑主机身份的问题，现将两项身份分开核对。
- 修复了冷启动阶段无法观察插件状态以及掉线后页面像卡死的问题，启动阶段即实时展示状态。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-remote-connect@0.6.0
```

- 历史版本包名为 `@winlin926/dsh-remote-connect`，安装后需重启 DSH 宿主。
- 通过旧版公网密码入口授权的设备需重新扫码配对；原局域网设备与既有隧道网关继续可用；部署或使用自建服务器需搭配 `0.6.0` 及以上版本插件。

## v0.5.0 — 2026-11-15

针对 DSH `0.2.2` 进行全面适配，完善手机端会话延续与文件预览能力。

### 新增

- 新增了基于宿主原生界面的完整手机端会话延续：在手机浏览器中可继续已有会话、审批工具，以及查看和下载工作区文件（普通文件上限 48 MiB）。
- 新增了电脑端已授权设备的查看、重命名与撤销管理，以及外网入口电脑身份核对。

### 优化与变更

- 优化了扫码配对稳定性，配对领取失败时支持直接重试。
- 优化了 README 文档与界面截图，并补充从已停更插件 `dsh-roam` 迁移的说明。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-remote-connect@0.5.0
```

- 历史版本包名为 `@winlin926/dsh-remote-connect`，更新后重载或重启 DSH，既有授权与设置继续保留。
- 从 `dsh-roam` 迁移的旧用户请先停用旧插件再安装本插件，旧配置不会自动导入。

## v0.4.1 — 2026-11-14

适配 DSH `0.2.2-rc.3` 宿主调整并补齐多处连接稳定性修复。

### 优化与变更

- 更新了手机端功能说明截图。

### 修复

- 修复了侧栏入口位置与 DSH 宿主导航栏不对齐的问题。
- 修复了配对领取遇网络失败后状态持续卡在待领取的问题。
- 修复了设备授权信息保存失败时会留下半套残缺凭据的问题。
- 修复了公网网关识别不准以及重复点击导致 ACME 证书重复签发的问题。
- 修复了已中断的流式请求长期占用连接不释放的问题。
- 修复了配对链接复制、中文输入法组合提交、文件预览及面板文字对比度上的体验问题。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-remote-connect@0.4.1
```

- 历史版本包名为 `@winlin926/dsh-remote-connect`，安装或更新后重启宿主即可，既有设备授权继续保留。

## v0.4.0 — 2026-11-08

针对手机端面板交互、状态轮询与网关传输链路进行一轮安全与稳定性加固，宿主界面保持不变。

### 新增

- 新增了局域网 HTTP 环境下复制配对链接的兼容降级方案。

### 优化与变更

- 优化了手机面板触控尺寸与软键盘弹出时的可视区适配（输入框自动随键盘上移）。
- 优化了面板轮询策略：页面隐藏时自动暂停刷新，同一时刻仅允许一个状态请求在途。
- 调整了断线与授权失效提示为支持键盘操作的对话框，并将强调色统一固定为陶土橙（移除三色切换）。

### 修复

- 修复了偶发异常导致 DSH 宿主进程异常退出的问题。
- 修复了长文本回复流式传输中途被截断的问题。
- 修复了冷启动时反复全量下载启动脚本的问题。
- 修复了断线重连等待间隔过长的问题（最大退避时间收紧至 30 秒）。
- 修复了文件预览链接在连续访问下无限续期的问题，现设置 12 小时有效期上限。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-remote-connect@0.4.0
```

- 历史版本包名为 `@winlin926/dsh-remote-connect`（本版本 GitHub Release 未附带单独 `.tgz` 附件，请通过 npm 安装或升级并重启宿主）。

## v0.3.0 — 2026-10-30

架构重构版本：手机端不再内置独立聊天前端，改为直接接入并展示电脑上正在运行的 DSH 原生界面（需 DSH `0.2.1-rc.5+`）。

### 新增

- 新增了面向宿主的手机端薄注入层：仅保留软键盘适配、输入框字号、状态栏主题配色、本地文件链接拦截及启动/断线提示页。

### 优化与变更

- 移除了插件内置的定制手机前端与「自定义界面 / 原生界面」切换选项：升级电脑端 DSH 后手机刷新即可获得最新宿主能力，大幅缩减安装包体积与外部依赖。

### 升级与兼容性

```powershell
dsh plugin --profile <profile> add @winlin926/dsh-remote-connect@0.3.0
```

- 历史版本包名为 `@winlin926/dsh-remote-connect`（本版本 GitHub Release 未附带单独 `.tgz` 附件），要求 DSH `0.2.1-rc.5` 或更高版本，安装后需重启 DSH。
- 旧版保存的界面模式配置会被自动忽略，已配对的手机无需重新扫码。

## 早期版本（无发布说明留存）

以下版本既没有 `docs/release-notes.md`，也没有对应的 GitHub Release，因此只保留版本号与标签日期，不做功能描述。

- `v0.2.11` — 2026-11-21（0.2 维护线补丁，实际发布晚于 `v0.6.0`）
- `v0.2.10` — 2026-11-16（0.2 维护线补丁，与 `v0.6.0` 同日）
- `v0.2.9` — 2026-10-23
- `v0.2.8` — 2026-10-23
- `v0.2.7` — 2026-10-07
- `v0.2.6` — 2026-10-06
- `v0.2.5` — 2026-10-06
- `v0.2.4` — 2026-10-04
- `v0.2.3` — 2026-10-04
- `v0.2.2` — 2026-10-04
- `v0.2.1` — 2026-10-04
- `v0.2.0` — 2026-10-03
- `v0.1.0` — 2026-10-03
