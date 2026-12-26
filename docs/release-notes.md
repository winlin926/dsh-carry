# v1.3.5

## 中文

DSH Carry v1.3.5 修复了手机与电脑处于同一局域网时仍长时间使用公网线路的问题，优化了 Android 客户端的启动体验和弱网下的连接稳定性。

### 优化与变更

- 优化了局域网地址的选择顺序，电脑装有虚拟网卡或代理网卡时，优先尝试实际的局域网地址。
- 优化了 Android 客户端刷新连接线路的方式，连接 Wi-Fi 时优先通过局域网获取线路信息，减少公网响应较慢时的等待。
- 调整了「初始化耗时较长」的提示时机，减少网络较慢时过早出现提示的情况。
- 在 Android 客户端中选择「局域网优先」但仍使用公网线路时，控制中心会提示前往应用设置检查连接线路。

### 修复

- 修复了公网线路探测或局域网直连意外断开后，手机可能长时间无法自动切回局域网的问题。
- 修复了通过 HTTPS 访问时，页面预加载失败可能导致会话无法打开的问题。
- 修复了 Android 客户端升级后首次启动或手动重连时，可能误用公网线路的问题。
- 修复了 Android 客户端的启动画面可能遮挡配对页面或反向代理错误页面的问题。
- 修复了 Android 启动画面未跟随应用内深浅色设置的问题。
- 修复了 v1.3.4 之前的 Android 客户端无法在控制中心清除资源缓存的问题。

### 升级与兼容性

- 更新电脑端插件后，仅在面板提示「重启 DSH 后生效」时重启 DSH。原有配对和配置将保留，无需重新扫码。
- 建议将电脑端插件和 Android 客户端一并升级至 v1.3.5，以获得完整的连接和启动优化。
- 自建服务器：旧版电脑端插件首次向新版自建中继注册时若只看到通用的 HTTP 426，请更新电脑端插件后重试；已有有效凭据可继续使用，手机端无需处理。

## English

DSH Carry v1.3.5 fixes an issue where phones could remain on a public route even when connected to the same LAN as the computer. It also improves Android startup and connection stability on slower networks.

### Improvements and Changes

- Improved LAN address selection to prioritize physical network adapters over virtual or proxy adapters.
- Improved how the Android app refreshes connection routes on Wi-Fi. It now checks the LAN first to reduce delays when public connections are slow.
- Adjusted the timing of the slow initialization warning to avoid premature notifications on slower networks.
- Added a reminder in the Android Control Center to check the app’s connection settings when “Prefer LAN” is selected but a public route is still in use.

### Fixed

- Fixed an issue where a public route check or an unexpected LAN disconnection could prevent the phone from switching back to a direct LAN connection for an extended period.
- Fixed an issue where a failed page preload over HTTPS could prevent conversations from opening.
- Fixed an issue where the Android app could incorrectly fall back to a public route on the first launch after an update or during a manual reconnect.
- Fixed an issue where the Android launch screen could obscure pairing or reverse proxy error pages.
- Fixed an issue where the Android launch screen did not follow the app’s light or dark theme setting.
- Restored the ability to clear cached assets from the Control Center in Android app versions earlier than v1.3.4.

### Upgrade and Compatibility

- After updating the desktop plugin, restart DSH only when the panel says “Restart DSH to apply”. Existing pairings and settings are preserved.
- We recommend updating both the desktop plugin and Android app to v1.3.5 to benefit from all connection and startup improvements.
- Self-hosted relays: if an older desktop plugin only shows a generic HTTP 426 when first registering with a newer relay, update the desktop plugin and retry. Existing valid credentials keep working, and phones need no action.
