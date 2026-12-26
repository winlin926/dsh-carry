<p>
  简体中文 · <a href="self-host.en.md">English</a>
</p>

# 自建服务器部署指南（remote-server）

`remote-server/` 是插件配套的自建服务器：它让已配对的 Host（电脑上的 DSH）与手机在
跨网络时仍能建立连接。节点做三件事——公开自己的节点身份、配对登记、隧道流量转发。

**信任边界：HTTPS/WSS 只保护「手机到节点」「主机到节点」这两段传输。节点会终止
TLS 并代理 HTTP/SSE/WebSocket 转发，节点或隧道运营者可能看到转发的请求与内容；本服务不提供
端到端加密。本仓库的发行方不托管任何节点。请只把节点交给你信任的运营者。**

**数据边界**：服务端不持有 Host/手机的私钥，不落盘聊天或审批内容，日志对 token、ticket、
cookie、authorization、identityKey、ciphertext 等字段打码；持久化内容见第 8 节。

## 1. 前置条件

- 一台有公网 IP 的 Linux 主机（或 VPS），建议 1 vCPU / 1 GiB 内存起。
- 一个域名（示例 `relay.example.com`），A/AAAA 记录指向该主机。
- 安全组/防火墙放行：

| 端口 | 协议 | 用途 |
| --- | --- | --- |
| 80 | TCP | ACME HTTP-01 校验与 HTTPS 跳转 |
| 443 | TCP | HTTPS + WSS `/v1/tunnel`（Host 反向隧道） |

- Docker Engine 24+ 与 Compose v2。
- **单实例部署**：在线转发成员表保存在进程内存中，持久化采用单写者 `node:sqlite`。单个 `remote-server` 容器已可同时服务多台电脑与多台手机，请不要对服务端做多副本水平扩容。

## 2. 部署

```sh
git clone <this-repository> dsh
cd dsh/remote-server
cp .env.example .env
```

编辑 `.env`，至少改这几项（其余保持默认即可）：

- `SITE_ADDRESS`：公网域名，如 `relay.example.com`
- `PUBLIC_ORIGIN`：`https://` + 同一域名
- `ACME_EMAIL`：证书通知邮箱

启动：

```sh
docker compose up -d --build
docker compose ps
```

Caddy 首次启动会向 Let's Encrypt 申请证书（需要 DNS 已生效、80/443 可达），通常几十秒内完成。

**注册默认开放**：`POST /v1/hosts` 不需要注册令牌。节点靠注册限流（同源/同 IP 的频率与并发上限）
与双端授权保护——注册本身不授予跨主机访问权，只有「手机确认 + 电脑批准 + 指纹一致」才产生设备
授权。不需要、也不要在 `.env` 里配置任何共享令牌。

**节点身份**：首次启动时，节点在数据目录生成 Ed25519 节点身份并持久保存到
`/data/node-identity.json`（`DATA_DIR` 即 compose 数据卷内的 `/data`；文件权限 `0600`，原子写）。
节点在启动时就有身份，不依赖是否已有 Host 注册。**该文件只保存节点身份公钥，生成时的私钥不保留**：不要删除、
不要覆盖、不要提交到 Git 或放进公开备份。丢失或更换它会让节点指纹变化，所有已添加该节点的
客户端都需要重新确认（见第 5 节）。

## 3. 健康检查

```sh
curl -sS https://relay.example.com/healthz
curl -sS https://relay.example.com/v1/config
curl -sS https://relay.example.com/.well-known/dsh-remote
```

`/healthz` 返回 `{"ok":true,"version":"<当前版本>"}`。

`/.well-known/dsh-remote` 是 v2 统一节点契约，返回形如：

```json
{
  "protocol": 2,
  "kind": "service",
  "name": "My Public Node",
  "version": "<当前版本>",
  "capabilities": ["pairing", "official-ui"],
  "node": {
    "id": "<43 字符 base64url>",
    "fingerprint": "<32 位小写 hex>",
    "publicKey": "<Ed25519 SPKI DER 的 base64url>"
  }
}
```

服务节点**不会**返回扁平的 `hostId`/`fingerprint`：一个节点可以被多台 Host 共用，扁平字段无法
如实表达。`node.id` = `base64url(sha256(SPKI DER))`，`node.fingerprint` = 同一摘要前 16 字节的
小写十六进制；界面上展示为 8 组 4 位大写，如 `0E2E-A5C3-9BEC-BE17-4B29-8006-E0B1-4EA0`。
`/v1/config` 返回公开配置（协议、类型、名称、版本、能力与配对公钥 `pairingKey`），不含任何私钥。

> 仓库 CI 仅在本地容器做 HTTP 冒烟校验；公网首次上线或更换域名后，请务必用真实的 `https://` 域名跑通以上三条检查（不加 `-k`），确认 Caddy 已成功签发并加载正式 TLS 证书。

## 4. 接入 Host 与手机

1. 在电脑端 DSH 打开「远程控制 → 外网访问 → 自建服务器」，在「自建服务器地址」中填入 `https://relay.example.com`，点击「添加服务器」。插件会请求
   发现文档，并在「自建服务器」列表中显示节点名称、地址、协议版本（`v2`）与节点指纹（8 组 4 位大写）。
   核对指纹是否与第 3 节一致。
2. 确认指纹后，在对应服务器旁点击「连接」。就绪后回到「连接与设备」，待「扫码配对」区二维码上方显示「外网入口」即可扫码（`https://relay.example.com/pair#v=1&ticket=...&key=...`）。
3. 手机可通过蜂窝网络或其他 Wi‑Fi 扫码。核对手机页面上的**目标主机指纹**与电脑端「设备」待确认请求中的**指纹**（均为 8 组 4 位大写）是否一致。
4. 在手机点「确认是本机」，再到电脑端「设备」里核对设备名并点「允许」。两端在票据有效期内确认后才会签发设备 Cookie。断网后可留在配对页重试，具体行为见[配对协议](public-node.md#7-配对)。

**多 Host 共用同一节点**：同一节点可以注册多台 Host，节点指纹不变；各 Host 的设备、配对关系与隧道互相隔离，任何 Host 的凭据都不能读写其它 Host 的资源或隧道。

### 多机切换中心（`/hosts`）

同一台手机配对接入同一自建服务器的多台电脑后，可直接访问 `https://relay.example.com/hosts`，或在手机端打开「设置 → 远程控制」，在「电脑连接」中点「切换电脑 →」切换到其他在线电脑。若当前绑定的电脑已离线且名下还有其他已配对电脑，打开自建服务器首页 `/` 时也会自动引导至 `/hosts`。

在支持此功能的手机浏览器中打开自建服务器页面，从菜单选「添加到主屏幕」。从自建服务器配对页或 `/hosts` 添加时，图标启动地址是自建服务器首页 `/`；打开后会按设备的配对和绑定状态显示配对页、宿主页面或 `/hosts`。要从自建服务器配对页或 `/hosts` 添加，`remote-server` 需升级到 `0.11.0` 或更新版本并重建容器（见第 6 节）；现有节点数据、指纹和配对记录保留，无需重新配对。

<p align="center"><img src="../assets/relay-hosts.png" width="360" alt="自建服务器 /hosts 多机切换中心手机端界面" /></p>

## 5. 备份与恢复

`data` 卷保存 `node-identity.json`（节点身份公钥）、`pairing-key.json`（用于校验配对持有证明的 X25519 密钥对，包含私钥）和 `remote-server.sqlite`（注册、授权、会话与资源）。丢失公钥文件会改变节点指纹，已信任该节点的客户端需重新确认；丢失或更换 `pairing-key.json` 后，未完成的配对认领需重新扫码；丢失数据库会丢失注册与配对记录。

快照前停止服务端，完整保存数据卷；运行中的 SQLite 不能只复制主数据库文件而遗漏 WAL。

```sh
docker compose stop remote-server
docker run --rm -v dsh-remote-server_data:/data:ro -v "$(pwd)":/backup alpine tar czf /backup/data.tgz -C /data .
docker compose start remote-server
```

恢复时停止服务端，在空数据卷中还原完整快照，再启动。数据库中的凭证和票据是哈希，但设备关系仍属于私有运行数据；快照和运行目录不提交公开仓库。

## 6. 升级

```sh
git pull
cd remote-server
docker compose up -d --build
```

数据卷保留 `node-identity.json`，**升级不改变节点指纹**。数据库迁移是版本表 + 幂等
`CREATE TABLE IF NOT EXISTS`，重启时自动执行，无需手工迁移脚本。

**1.1.0 升级说明**：自 1.1.0 起自建服务器隧道协议升级为 v2，且配对认领要求设备持有证明。请将电脑上的 `dsh-carry` 插件与 `remote-server` 同步升级到 `1.1.0` 或更高版本后重建容器；旧版插件或旧版自建服务器无法互通（会提示协议不兼容或连接失败）。数据卷中的 `node-identity.json`、`pairing-key.json` 与 `remote-server.sqlite` 会保留，节点指纹、配对记录与设置无需重新扫码。

**新版中继与旧版插件**：中继要求主机签名注册后，旧版电脑端插件首次向新版中继注册时可能只显示通用的 `HTTP 426` 错误（已发布的旧客户端无法显示更具体的升级文案）。请在电脑端更新 `dsh-carry` 插件后重试；已有有效凭据可继续使用，手机端无需处理。

## 7. 撤销设备 / 关闭节点

- 撤销某台手机：在手机端「当前手机」点「断开并解除本手机配对」并确认（「确认解除」），或在电脑端「设备」中点该设备旁的撤销授权并确认。
  撤销会立即断开该设备的连接，并通知自建服务器同步撤销对应的节点关系。节点接口 `DELETE /v1/hosts/:hostId/devices/:deviceId`（设备 Cookie）用于设备主动撤销自身与某台 Host 的关系。
- 在电脑端删除某个自建服务器时，插件会先调用 `DELETE /v1/hosts/:hostId`（Host Bearer，只允许删除自己）
  撤销该 Host 在节点上的注册并级联清理设备、关系、会话与票据；撤销失败不阻断本地删除，面板会提示
  「节点上的注册可能仍在…」，此时建议先停止自建服务器，在节点上执行 `pnpm --filter dsh-remote-server run admin:reset -- <hostId>`（容器内可执行 `node dist/remote-server/src/tools/reset-host.js <hostId>`）后重启自建服务器，再重试添加；重启可确保该 Host 的在线隧道与设备会话立即断开。
- 彻底下线：`docker compose down`（保留数据卷）或 `docker compose down -v`（同时删除数据，不可恢复）。

## 8. 安全说明

- **节点能看到转发内容**：节点终止 TLS 后以明文代理 HTTP/SSE/WebSocket 流量，节点或隧道运营者
  可能看到转发给本机的请求与内容；不提供端到端加密。不要把节点运营者视为不可见内容的保护者。
- 服务端**不持有** Host/手机的私钥，**不落盘**聊天或审批内容，**不记录**聊天/审批内容；
  日志对 token、ticket、cookie、authorization、identityKey、ciphertext 等字段一律打码。
- 自建服务器自身会生成并持久化用于配对持有证明的 X25519 密钥对（`pairing-key.json`，权限 `0600`、原子写）；私钥仅用于校验配对认领证明，不会出现在接口或日志中。文件损坏或公私钥不匹配时启动失败，不会静默重建。
- 持久化内容包括：节点身份公钥（`node-identity.json`）、配对持有证明密钥（`pairing-key.json`）、Host 公钥及其派生
  `hostId`/`fingerprint`、Host 凭证哈希、配对票据哈希、设备身份公钥、设备会话哈希、配对关系。
- 传输安全由 Caddy 终止 TLS；服务端只在 `TRUST_PROXY=1` 时信任 `X-Forwarded-*`。
- 所有写接口校验 Origin，设备 cookie 为 `Secure; HttpOnly; SameSite=Lax` 并绑定 HTTPS origin。
- 有多层限流（HTTP、注册、配对、升级、隧道帧），隧道帧头上限 16 KiB、负载上限 48 KiB（大包及 WebSocket 超长消息由发送端自动切片、接收端重组）。隧道协议 v2 对 HTTP 请求/响应与 WebSocket 增加高低水位流控（HTTP 保留 64 MiB 防御上限），另有空闲超时。
  注册默认开放由这些限流与双端授权共同兜底；若需要限制来源，请在 Caddy/反向代理层做 IP 白名单，
  不要引入应用内共享令牌。
- `remote-server` 仅承担公网 `/v1/tunnel` 反向隧道与官方界面流量转发，不参与局域网 P2P（局域网 WebRTC 直连由插件端直接在手机与电脑之间协商建立）。
