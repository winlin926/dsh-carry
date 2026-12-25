# v1.3.4

## 中文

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

## English

DSH Carry v1.3.4 makes reopening conversations faster, improves Android startup and self-hosted server performance, and adds an option to clear cached assets without losing device pairings.

### Added

- Added “Clear cached assets” to the mobile web Control Center. The Android app can also clear cached web assets from Settings without requiring you to pair again.

### Improvements and Changes

- Improved resource loading on mobile. Unchanged plugins and static assets are reused when reopening conversations, reducing repeated downloads.
- Improved Android startup and automatic connections, reducing the time it takes to open a conversation.
- Improved data transfer over self-hosted servers and direct LAN connections, reducing network traffic and bandwidth usage.
- Improved performance in long conversations on mobile, reducing stuttering while AI responses are streaming.
- Reduced the frequency of public route checks when a direct LAN connection is stable, along with idle resource usage on mobile and desktop.

### Fixed

- Fixed an issue where plugin assets loaded in separate batches could overwrite each other's caches, causing unnecessary downloads when reopening conversations.

### Upgrade and Compatibility

- Restart DSH after updating the desktop plugin. Existing pairings and settings are preserved.
- Older self-hosted servers remain compatible. We recommend updating both the self-hosted server and Android app to v1.3.4 to benefit from all transfer and startup improvements.
