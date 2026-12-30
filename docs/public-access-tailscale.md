简体中文 · [English](public-access-tailscale.en.md) · [返回首页](../README.zh.md)

# 用 Tailscale 连接电脑

**Funnel** 提供公网 HTTPS 地址，手机无需安装 Tailscale。**Serve** 只允许同一 Tailnet 内获准的设备访问，手机也需要接入该网络。两种方式都由 Tailscale 管理证书。

## 零基础 3 分钟开通 Tailscale（配合一键开启外网）

### 第 1 步：安装并登录

在运行 DSH 的电脑上[安装 Tailscale](https://tailscale.com/download)，登录并确认已连接。

### 第 2 步：开启 HTTPS

在[管理后台 DNS](https://login.tailscale.com/admin/dns) 开启 **MagicDNS** 和 **HTTPS Certificates**。

### 第 3 步：放行 Funnel 权限（约 1 分钟）

如果没有 Funnel 权限，请管理员在[访问控制](https://login.tailscale.com/admin/acls)的 `nodeAttrs` 中为目标设备授权 `"attr": ["funnel"]`。保留原有策略。仅用 Serve 可跳过。

### 第 4 步：扫码连接

在电脑端「远程控制 → 外网访问」点「一键开启外网」。刚安装时可展开「Tailscale 固定地址」点「重新检测」。确认当前入口是 Tailscale，状态为「已就绪」。

回到「连接与设备」，看到「自动选路」后用手机流量扫码。核对安全指纹，手机点「确认指纹一致」，再到电脑核对设备名并点「允许」。公网入口可被外部访问，只批准自己的设备。

## 手动转发

自动开通成功后无需执行以下命令。手动配置时，使用 Carry 面板显示的端口（默认 `43128`），避免公开 DSH 内部端口。

| 模式 | 启动 | 查看地址 | 停止 |
| --- | --- | --- | --- |
| 私有 | `tailscale serve --bg http://127.0.0.1:43128` | `tailscale serve status` | `tailscale serve off` |
| 公网 | `tailscale funnel --bg http://127.0.0.1:43128` | `tailscale funnel status` | `tailscale funnel off` |

将输出的 `https://<机器名>.<tailnet>.ts.net` 填入「外网访问 → 自定义域名」，启用并检测。Serve 不通时，确认手机已接入同一 Tailnet，检查其他 VPN 或系统代理是否接管了 `*.ts.net` 流量。
