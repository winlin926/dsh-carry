# 测试指南

## 插件

DSH `0.2.x` 从 `0.2.2-rc.1` 起支持，Node.js 需满足 `>=24.9.0`。DSH `0.3.x`（含 `0.3.0-rc.1` 与 `0.3.0-rc.2`）要求 Node.js `^24.22.3 || >=26.13.1`。仓库开发依赖固定为 `0.3.0-rc.2`，构建和测试使用该版本要求的 Node.js 和 `packageManager` 指定的 pnpm。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm lint
pnpm typecheck
pnpm build
pnpm test
npm pack --dry-run --ignore-scripts --json > package-manifest.json
node scripts/check-package.mjs package-manifest.json
Remove-Item -LiteralPath package-manifest.json
```

包检查验证生产入口、类型声明和许可文件，拒绝测试、日志与私有运行数据。

## 电脑面板自动化回归

以下组件与状态测试可在 Node.js 中单独运行，无需启动浏览器、连接手机或操作日用 DSH。

```powershell
pnpm exec vitest run tests/remote-panel.test.ts tests/main-connection-card.test.ts tests/mobile-control-center.test.ts tests/infotip.test.ts tests/client-nodes.test.ts tests/plugin-update.test.ts tests/manage-permissions.test.ts tests/device-latency.test.ts
```

检查改名、端口校验、输入法、键盘焦点、外网失败提示、二维码过期、权限边界和两种版本查询接口。组件测试用测试对象记录聚焦和选中操作，实际窗口的焦点与尺寸需在宿主中另测。

## 宿主与连接回归

先构建插件，确保启动页测试读取本次生成的 `lib/boot.js`。两个版本的 CLI 各用独立的 `DSH_HOME` 和 `web` profile，加载同一个插件构建，避免写入日用配置。分别使用 `--host 127.0.0.1` 和 `--host ::1`，端口选 `--port 0`。每个地址再加 `--tls-cert` 和 `--tls-key` 重测一次。证书必须包含对应的 IP，私有测试 CA 仅在测试进程中通过 `NODE_EXTRA_CA_CERTS` 信任。

- 在 `0.2.2-rc.1` 和 `0.3.0-rc.2` 中分别启动、配对、打开手机首页，确认 `/api/remote.mux` 可以连接，HTTPS 宿主使用 WSS。
- 用模拟工具状态和节点发现响应测试测速。维护页、重定向、错误身份及边缘估算不得成为最快线路。删除、复测或切换入口后核对排名和当前域名的延迟。
- 手机本地通知先读取历史状态，转后台后验证首次完成、失败和阻断各提醒一次。电脑页面在已授权时每 10 秒查询一次配对请求，回到前台立即刷新。分别记录真机锁屏、蜂窝网络切换和系统推送结果。
- 用两种宿主错误格式模拟插件更新失败，核对面板显示的诊断信息、旧版消息和错误码。

## 自托管节点

```powershell
npm ci --prefix remote-server --ignore-scripts
npm --prefix remote-server run typecheck
npm --prefix remote-server test
node scripts/verify-node-v2.mjs
docker build -f remote-server/Dockerfile -t dsh-remote-server .
```

## 改名兼容性

更名后的包仍必须使用旧的运行时标识。在隔离的 `.qa/` profile 里验证：先装入本次构建的包，并把一份由 0.6.0 写出的 `dsh-remote-connect/<profile>` 存储目录放在 `DSH_HOME` 下。

- 新包能启动，面板、二维码与配对页正常渲染。
- 旧存储目录被继续读取：设备授权、公网节点和偏好文件在升级后照常可用，不重新生成。
- 客户端仍能访问 `/api/dsh-remote-connect/manage`，服务标识仍为 `dsh-remote-connect`。
- 新旧包不能同时装入同一个 profile；迁移顺序是先移除旧包再安装新包。

## 浏览器验收

先安装 ego-browser，并确保 `ego-browser.exe` 位于 PATH。在两个终端分别执行：

```powershell
pnpm qa:host
pnpm qa:browser
```

测试宿主使用独立 `.qa/` 目录，检查配对、设备撤销、文件预览、节点管理、插件更新以及桌面和窄屏布局；结束后停止测试宿主并清理测试数据。

### 电脑面板手工检查

1. 分别从侧栏和设置页打开面板。确认标题、页签、版本号和关闭按钮互不遮挡。使用方向键、Home、End 切换页签，滚动长列表时保留弹窗标题栏。
2. 编辑电脑名、设备名及自定义域名的转发端口。确认输入框自动选中原值，中文选词不会误提交。试验空名称、无效端口、保存失败和重试。按 Esc 只退出编辑并恢复焦点。
3. 切换「随 DSH 启动」，确认当前连接不变。分别开启、关闭连接并恢复测试偏好。检查地址切换、二维码刷新、待配对时的刷新保护、复制和指纹展开。
4. 点击右上角版本号。链接安装应说明需要手动更新。对支持更新的安装，核对目标版本并取消确认，检查焦点回到版本按钮。仅在隔离环境中验证实际安装。
5. 用中英文、浅色和深色检查未开启、已连接、长名称、多设备和错误状态。至少覆盖 320、390、540、680、760、1280px 宽度。五种外网设置逐行展开，确认无横向滚动和按钮遮挡。
6. 交付图片使用演示数据。扫码核对演示二维码，确保不含真实配对票据、设备授权或私有入口。分别记录自动化、真实宿主、浏览器模拟和实体手机结果。

## 主屏幕安装验收

用支持安装的手机浏览器访问 HTTPS 的 DSH 远程页面，从浏览器菜单选择「添加到主屏幕」，确认图标及启动页面。要在自托管中继的配对页或 `/hosts` 验证，服务端须为 `0.11.0` 或更新版本。模拟视口和服务端路由测试不能替代真实手机的安装验收。

## 双线路验收

用隔离 DSH 启动测试网关，将 `scripts/public-entry-double.mjs` 的 `--target` 指向该网关。手机通过 ADB reverse 打开测试入口，并使用面板产生的配对票据。安卓真机直连通过局域网建立，测试入口通过 USB 转发，方便分别切断两条线路。

1. 选择公网优先，完成一次设备授权并打开一个会话。检查 Host 已建立备用直连。
2. 停止测试入口。切到直连后在当前会话发送消息，并打开工作区预览。记录 Host 的直连请求计数。
3. 恢复入口，暂时关闭手机 Wi-Fi。在当前会话再次发送消息，随后恢复 Wi-Fi。核对两个消息的会话 ID 与执行次数，设备授权在切换期间保持有效。
4. 撤销测试设备。入口请求应返回 403，Host 应关闭该设备的直连。

首次打开域名需要入口可达。既有可信内网 HTTPS 可使用同域名直连。通过故障期间的 LAN 码建立的是局域网会话。公网恢复后可用域名入口开启双线路会话。生产域名、蜂窝网络与锁屏恢复按实际设备分别验证。
