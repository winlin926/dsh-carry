# v1.3.0

## 中文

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

- 更新电脑端插件后请重启 DSH。已配对的浏览器和主屏幕快捷方式可继续使用，无需重新扫码。
- Android 客户端支持 Android 8.0 及以上的 arm64-v8a 设备。首次使用时，请用客户端扫描电脑端「连接与设备」中的配对码，并在电脑上确认。
- 新增对 DSH 0.4.0-alpha.1 的支持，保留原有 DSH 0.2.x 和 0.3.x 兼容范围。

## English

DSH Carry v1.3.0 introduces the Android app. You can now swipe to open sidebars on your phone. Carry remembers recent connections, improves recovery after network changes, and adds support for DSH 0.4.0-alpha.1.

### Android app

- Scan a QR code or enter an address to add multiple computers. Choose a computer to connect to automatically at startup. On Wi-Fi, the app tries its saved local address first.
- Continue the same DSH conversation you started on your computer. Tap “+” beside the message box to take a photo, choose an image, or upload a file.
- Get approval requests, AI questions, and task completion alerts in the background, even when your phone is locked.
- Press Back to dismiss the keyboard, menus, and sidebars one at a time without losing your draft. Once the conversation has loaded, press Back twice on the main chat screen to return to My Computers.
- Check for and install updates in place. Host plugin upgrades automatically prompt compatible updates, using your paired computer over LAN to accelerate downloads with signature verification and automatic GitHub fallback.
- Added a Settings page to switch appearance modes, clear web cache, and test or switch connection routes.

### New

- Swipe left or right in a conversation to open or close either sidebar.
- Added a mobile workspace directory picker to browse computer folders, switch drives, enter a path, or create new folders.
- Carry remembers the last working route separately for Wi-Fi and cellular connections to reduce wait times when reconnecting.
- Download the Android app from GitHub or over your local network using the desktop panel. You can also download the APK from the control center in an Android browser.
- View the plugin version and open the GitHub project from the mobile control center.

### Improvements and changes

- Redesigned the DSH Carry logo and unified app icons across platforms.
- The desktop Connection & Devices and Remote Access panels make it easier to see each device’s route and last activity, along with the status of each remote connection.
- Reopening a session now reuses cached plugin files to reduce repeat downloads.
- After a network change, Carry reconnects the current session before resuming other connections.
- If a self-hosted relay misses a pairing decision, the computer sends it again after reconnecting.
- File previews now better protect folders containing browser and cloud service credentials on Windows.

### Fixes

- Fixed an issue where the phone could time out during pairing and be unable to continue even though the computer had received the request.
- Fixed an issue where Carry could treat a slow but working public connection as offline with Prefer Public selected.
- Fixed an issue where a disconnected tunnel could still appear ready after a failed switch to another provider.
- Fixed an issue where sessions on a self-hosted relay could disconnect after two idle minutes despite regular heartbeats.

### Upgrading and compatibility

- Restart DSH after updating the desktop plugin. Existing browser pairings and Home Screen shortcuts continue to work without another scan.
- The app requires Android 8.0 or later on arm64-v8a devices. To pair it for the first time, use the app to scan the code under Connection & Devices on your computer, then approve the request there.
- This release adds support for DSH 0.4.0-alpha.1 and retains the existing DSH 0.2.x and 0.3.x compatibility ranges.
