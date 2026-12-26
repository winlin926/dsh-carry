# dsh-carry AI 自动体检与配置指南

> 本手册面向本地 AI 助手（DSH、Claude Code、Cursor、Codex 等）。请严格按顺序执行：**先只读体检 → 大白话汇报并确认路线 → 按选型查阅对应教程执行 → 验收**。

## 第一步：只读环境体检（严禁修改系统或安装软件）

先根据用户操作系统运行以下**只读**命令，收集现有环境与端口情况：

### Windows（PowerShell）

```powershell
$PSVersionTable.PSVersion.ToString()
node -v
dsh --version
Get-ChildItem "$env:USERPROFILE\.dsh\profiles" -Name -ErrorAction SilentlyContinue
dsh plugin --profile default list 2>$null
foreach ($cmd in 'tailscale','cloudflared','caddy','docker') {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { "$cmd`: installed" } else { "$cmd`: missing" }
}
tailscale version 2>$null; tailscale status 2>$null
cloudflared --version 2>$null; caddy version 2>$null; docker --version 2>$null
Get-NetTCPConnection -LocalPort 43128 -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,State,OwningProcess
```

### macOS / Linux（Bash / Zsh）

```sh
uname -a && echo "SHELL=$SHELL"
node -v
dsh --version
ls -1 ~/.dsh/profiles 2>/dev/null
dsh plugin --profile default list 2>/dev/null
for cmd in tailscale cloudflared caddy docker; do
  command -v "$cmd" >/dev/null 2>&1 && echo "$cmd: installed" || echo "$cmd: missing"
done
tailscale version 2>/dev/null; tailscale status 2>/dev/null
cloudflared --version 2>/dev/null; caddy version 2>/dev/null; docker --version 2>/dev/null
(lsof -nP -iTCP:43128 -sTCP:LISTEN 2>/dev/null || ss -tlnp 2>/dev/null | grep ':43128' || true)
```

> 当前构建支持 DSH `0.2.x`（从 `0.2.2-rc.1` 起，Node.js `>=24.9.0`），以及 `0.3.x`（含 `0.3.0` 各 RC 版）、`0.4.0-alpha.1` 和 `0.4.0-rc.1`（Node.js `^24.22.3 || >=26.13.1`）。升级前请核对已安装插件的 `engines.dsh` 范围。若存在其他 profile（如 `web`），请对对应 profile 运行 `dsh plugin --profile <profile> list` 确认是否已装 `@winlin926/dsh-carry`。

## 第二步：大白话汇报现状并推荐最短路径

体检完成后，先用 **3–5 句大白话**向用户汇报：
1. 电脑里已经有什么（Node/DSH 版本、是否已装插件、已有 Tailscale/cloudflared/Caddy/Docker 状态、`43128` 端口是否空闲）。
2. 还缺什么（例如 Node 过旧、插件未装或公网工具未登录）。
3. 结合结果推荐最省事的一条路，**等用户确认后再动手**：
   - 已安装并登录 Tailscale → 直接推荐「一键开启外网」（点一下拿固定 `*.ts.net` 地址）。
   - 仅装了 `cloudflared` → 可直接用「一键开启外网」起临时隧道，或建议加装 Tailscale 获取固定地址。
   - 公网工具均未安装 → 询问用户：**先仅在同一 Wi‑Fi 下使用**，还是**需要出门跨网使用**（若是，再按用户是否有域名/VPS 选型）。

## 第三步：按选型路由到仓库现有文档

用户确认路线后，不要凭记忆编造步骤，直接读取对应文档操作：

| 使用场景 | 推荐路线 | 参考文档 |
| --- | --- | --- |
| 仅同 Wi‑Fi 局域网 | 直接安装插件，点击「开启连接」后扫码 | 无需额外文档（见下文安装命令） |
| 免域名免服务器一键开启外网 | Tailscale Funnel（推荐）或 `cloudflared` 临时隧道 | [Tailscale 教程](public-access-tailscale.md) |
| 已有 Cloudflare 域名 | Cloudflare Tunnel（`cloudflared` 固定域名） | [Cloudflare Tunnel 教程](public-access-cloudflare.md) |
| 已有云服务器（VPS） | Caddy 自动 HTTPS 反代（搭配 `SSH -R` 等），或部署 `remote-server` 自建服务器 | [Caddy VPS 教程](public-access-caddy.md) / [自建服务器指南](self-host.md) |
| 远程 Linux / GPU 开发机（SSH 登录） | 远端常驻 `dsh web`，本地用 `ssh -L` 打开面板完成外网配对 | [远程 Linux / SSH 指南](remote-linux.md) |
| 国内网络且无 VPS | SakuraFrp 内网穿透 | [SakuraFrp 教程](public-access-sakura.md) |

**关键约束（务必遵守）：**
- 插件安装命令：`dsh plugin --profile <profile> add @winlin926/dsh-carry@latest`（`<profile>` 常见为 `default` 或 `web`）。
- 首次安装后如未出现面板，请重载 DSH。通过面板更新插件后，仅在提示「重启 DSH 后生效」时重启。
- 公网网关默认固定端口为 **`43128`**，不要随意修改，否则隧道命令、一键开启外网与文档默认配置会不匹配。

## 第四步：安全护栏（必须遵守）

- **禁止擅自改动系统**：未经用户明确同意，严禁安装系统软件、修改防火墙全局规则或写入未确认的配置文件。
- **敏感与交互操作必须停下来交给用户**：遇到以下操作时，给出清晰指引并**停下来等用户亲自操作或提供信息**：
  - 登录 Tailscale / Cloudflare / SakuraFrp 账号或扫码授权；
  - 在 Tailscale 控制台修改 ACL（添加 `attr: ["funnel"]`）；
  - 填写自有域名、VPS IP、SSH 凭据或自建服务器密钥/Token。
- **严禁编造或泄露凭据**：绝不捏造域名、Token 或指纹，绝不将密钥、Cookie 或本地配置提交到 Git。

## 第五步：装完验收清单

完成后引导用户核对以下 3 项：
1. 重启 DSH 后，侧栏出现「**远程控制**」；点击「开启连接」即可生成配对二维码。
2. 若仅用局域网：手机连同一 Wi‑Fi 扫码，电脑端「设备」里核对设备名后点击「允许」即可进入会话。
3. 若配置了公网入口：「外网访问」显示「已就绪」；回到「连接与设备」，待二维码上方显示「外网入口」后扫码，手机切换蜂窝网络可打开**主机指纹核对页**，双端指纹一致。
