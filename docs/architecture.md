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

## 线路与文件

- [Android 自动选路](../android/app/src/main/java/com/winlin926/dshcarry/ui/LanEntryPolicy.kt)在启动时并行检查同一主机的可用地址，先用通过指纹与授权检查的入口。跳过已撤销地址，公网 Cookie 不复制到 HTTP。
- 进入局域网或回到前台时，App 重新比较可用的局域网、公网和自建中继入口，之后每 30 秒复查。当前页面已走 WebRTC 时也考虑直连延迟。跨地址切换要连续两次快至少 3 毫秒且降幅至少 10%，并通过授权检查。正在上传、草稿或附件无法恢复、页面状态不明时，保留当前页面。手动指定的入口可用时优先保留。
- [公网连接](../src/boot/line-selector.ts)可切为 WebRTC 直连。[传输层](../src/boot/direct-transport.ts)切换后只重试未取消的 GET 和 HEAD，避免重复写入。
- [自建服务器](self-host.md)通过电脑主动建立的 [WSS 隧道](../src/service-node.ts)转发请求。节点身份与主机身份的区别见[节点协议](public-node.md)。
- [文件预览](../src/workspace-preview.ts)校验真实路径、文件句柄和 48 MiB 上限。HTML 在沙箱中加载配套资源，额外文件由用户逐次批准，敏感路径始终禁止。

## 配置与恢复

| 所在位置 | 持久化内容 | 排查注意事项 |
| --- | --- | --- |
| 电脑端 `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`、`preferences.json`、`devices.json`、`public-nodes.json`、`service-nodes.json` | 未设 `DSH_HOME` 时以 `~/.dsh` 为根。不同配置名彼此独立，切错配置可能看起来像丢失配对 |
| 同一配置目录 | `vapid.json`、`push-subscriptions.json`、`boot-reports.jsonl` | 启动报告按大小裁剪。分享前仍要检查路径和地址，勿提交凭据、二维码或预览链接 |
| 自建服务器 `DATA_DIR` | `remote-server.sqlite`、`node-identity.json`、`pairing-key.json` | 一并保留身份、配对密钥和数据库，按部署指南做一致性备份 |
| 手机 | 浏览器或 GeckoView 的站点数据、客户端主机记录、线路缓存 | 清除站点数据可能需要重新配对。重置线路偏好不能代替撤销授权 |

[构建配置](../tsdown.config.ts) · [Android 回归手册](android-regression.md) · [发布工作流](../.github/workflows/publish.yml)
