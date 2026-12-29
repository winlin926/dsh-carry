# remote-server（DSH 自建服务器）

自建服务器：把电脑上的 DeepSeek Harness（Host）与手机浏览器（Client）配对，并在两端之间转发隧道帧与官方界面流量。服务端只做节点身份、关系、路由、限流与流量转发，**不持有 Host/手机的私钥**。

**信任边界**：HTTPS/WSS 只保护「手机到节点」「主机到节点」两段传输。节点终止 TLS 并代理 HTTP/SSE/WebSocket，**节点运营者可能看到转发的请求与内容**；本服务不提供端到端加密。节点解析隧道帧头并转发负载，不持久化业务正文，但不要把它当作对运营者的内容保护。

- 运行时：Node.js 24（`node:sqlite` 内置 SQLite，无需原生模块）
- 语言：TypeScript，`tsc` 编译，`module: NodeNext`
- 依赖：仅 `ws` 与 `zod`（`zod` 用于节点契约校验）
- 共享协议与工具：直接复用仓库 `src/remote/tunnel-protocol.ts`、`src/remote/node-api.ts`、`src/remote/identity.ts` 与 `src/remote/mux-probe.ts`，Host/Client 与节点共用同一帧类型、身份派生与主连接探测逻辑

## 统一节点契约（v2）

`GET /.well-known/dsh-remote`（`application/json; charset=utf-8`、`cache-control: no-store`、不返回 3xx）：

```json
{"protocol":2,"kind":"service","name":"我的自建服务器","version":"<当前版本>","capabilities":["pairing","official-ui"],"node":{"id":"<base64url 43 字符>","fingerprint":"<32 位小写 hex>","publicKey":"<base64url SPKI DER，Ed25519 44 字节 → 59 字符>"}}
```

- `kind` 固定 `"service"`；`protocol` 为数字 `2`，客户端必须拒绝其他值。
- `capabilities` 默认是 `["pairing","official-ui"]`，必须含 `pairing`，未知能力会让启动直接失败（失败关闭）。协议里没有 relay/turn 能力；旧版 `.env` 遗留的 `cache` 会被静默忽略、不再对外宣告（静态资源缓存能力已移除）。
- `node.id` = base64url(sha256(节点公钥的 SPKI DER))，43 字符；`node.fingerprint` = 同一 sha256 前 16 字节的小写十六进制（32 字符）；`node.publicKey` = base64url(SPKI DER)。客户端必须自行解码并复核摘要，不得信任节点返回的 `id`/`fingerprint`。
- **服务节点不返回扁平的 `hostId`/`fingerprint`**：一个服务节点可以承载多台 Host，扁平字段属于 `kind: "gateway"` 的旧式网关，不应出现在 service 文档里。
- `name`、`version` 可由 `NODE_NAME`、`NODE_VERSION` 覆盖。
- 节点身份持久化在 `DATA_DIR/node-identity.json`：`{version:1,algorithm:"ed25519",publicKey,createdAt}`，权限 0600、临时文件 + rename 原子写；生成时的私钥不保留，不出现在文件、接口与日志里。文件损坏时启动直接失败并报「节点身份文件已损坏」，**不会静默重建**（重建会改变指纹，等于让所有已信任该节点的客户端失效）。
- 节点身份与 Host 无关：启动即有身份（不存在"第一个 Host 注册前的占位值"），多台 Host 注册、注销、注销后重注册都不改变 `node.id`/`node.fingerprint`；重启读取同一 `node-identity.json`，值保持不变。丢失该文件会得到新指纹，需重新分发节点地址/记录。
- 配对密钥持久化在 `DATA_DIR/pairing-key.json`：首次启动生成并原子写入（权限 `0600`）X25519 密钥对，用于校验 `POST /v1/pairings/claim` 的设备持有证明；私钥仅在进程内使用，不出接口、不写日志，文件损坏或公私钥不匹配时启动失败，**不会静默重建**。

`GET /v1/config` 返回同一份公开身份及配对公钥：`{protocol:2,kind:"service",name,version,capabilities,node:{id,fingerprint,publicKey},pairingKey}`（`pairingKey` 为 X25519 SPKI DER 的 base64url，不含私钥），`no-store`。

## 架构

### 进程与请求路径

```
浏览器 ──HTTPS/WSS──▶ Caddy（TLS 终止，可选）──HTTP/WSS──▶ remote-server ──▶ SQLite（单实例）
Host ───HTTPS/WSS──▶                                              │
                                                                  ├─ 解析帧头并转发负载（业务正文不落盘）
                                                                  ├─ 节点身份：<DATA_DIR>/node-identity.json（0600）
                                                                  └─ 配对密钥：<DATA_DIR>/pairing-key.json（0600）
```

- `src/app.ts`：装配 HTTP 服务与隧道升级（请求限流、跨源拒绝、路由分发、优雅关闭）；启动时先加载/创建节点身份与配对密钥。
- `src/node-identity.ts`：节点身份文件的加载、校验、原子生成与 `nodeId`/`fingerprint` 派生。
- `src/pairing-key.ts`：X25519 配对持有证明密钥对（`pairing-key.json`）的加载、校验与原子生成。
- `src/http/routes/*`：按资源拆分（discovery、landing、hosts、pairings）。
- `src/tunnel/hub.ts`：`/v1/tunnel` Host 反向隧道集线器（鉴权、hello、心跳、帧路由、背压）。
- `src/tunnel/proxy.ts`：把已配对设备的 HTTP/WebSocket 请求经隧道转发给 Host。
- `src/db.ts`：`node:sqlite` `DatabaseSync`、迁移表、幂等建表。
- `src/repositories.ts`：所有 SQL 访问集中在此；其余模块不直接拼 SQL。
- `src/pairing.ts`：二维码配对状态机（票据、双端确认、发 cookie、落关系）。
- `src/identity.ts`：token 生成/哈希、`identityKey` 的 SPKI DER 校验、`hostId`/`fingerprint` 推导、constant-time 比较。

### SQLite 表结构（`schema_migrations` 版本化迁移，`CREATE TABLE IF NOT EXISTS` 幂等）

| 表 | 主键 | 作用与字段 |
| --- | --- | --- |
| `schema_migrations` | `version` | 已应用迁移版本 |
| `hosts` | `host_id` | 已注册电脑：`device_id`、`name`、`identity_key`、`fingerprint`、`client_version`、`credential_hash`（只存 sha256）、`created_at`、`last_seen_at` |
| `pairing_tickets` | `ticket_hash` | Host 生成的一次性票据：`host_id`、`expires_at`、`created_at`、`request_id`（被 claim 后写入，唯一） |
| `pairing_requests` | `request_id` | 配对请求：`host_id`、`ticket_hash`、客户端描述、`claim_token_hash`、`state`（`pending/client_approved/host_approved/complete/rejected`）、`expires_at`、双端确认时间、`cookie_issued_at` |
| `devices` | `device_id` | 手机/浏览器设备身份：`name`、`platform`、`identity_key`、`created_at`、`last_seen_at` |
| `relationships` | `(host_id, client_device_id)` | 已配对关系：`client_identity_key`、`created_at`、`revoked_at` |
| `device_sessions` | `credential_hash` | 设备 cookie（只存哈希）：`device_id`、`bound_origin`（cookie 与 origin 绑定）、`bound_host_id`（当前选中的 Host）、`created_at`、`last_seen_at`、`expires_at` |

所有凭证/票据只以 `sha256(hex)` 形式落库；Host/手机私钥、cookie 明文、密文正文从不入库。节点身份公钥单独保存在 `<DATA_DIR>/node-identity.json`（`0600`，原子写，生成时的私钥不保留）；节点的 X25519 配对密钥对保存在 `<DATA_DIR>/pairing-key.json`（`0600`，原子写，私钥不入库、不出接口、不写日志）。

### HTTP 接口

统一错误体：`{"error":{"code":"...","message":"..."}}`，敏感字段不回显。写请求若带 `Origin` 必须与 `PUBLIC_ORIGIN`（或 `ALLOWED_ORIGINS`）一致，否则 `403`。

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/.well-known/dsh-remote` | 无 | v2 节点契约（见上），`no-store`、无 3xx |
| GET | `/healthz` | 无 | `{ok:true,version}` |
| GET | `/v1/config` | 无 | `{protocol:2,kind,name,version,capabilities,node,pairingKey}`，与发现文档同源并附带 X25519 配对公钥、不含私钥 |
| POST | `/v1/hosts` | 无（默认开放，须带签名证明） | `{deviceId,name,identityKey,clientVersion,proof}`（`identityKey` = base64url(SPKI DER)，`proof` 为主机私钥对注册摘要的签名）→ `201 {credential,host:{hostId,deviceId,name,fingerprint}}`（凭证只返回一次，仅存哈希）。缺少 `proof` 返回 `426 CLIENT_UPGRADE_REQUIRED`，`proof` 无效返回 `401 HOST_PROOF_INVALID`；同一 `deviceId` 重复注册返回 `409 HOST_ALREADY_REGISTERED`，公钥已被其他 Host 使用返回 `409 IDENTITY_IN_USE`，不是合法 SPKI 公钥或 `deviceId` 与派生 `hostId` 冲突返回 `400`（失败关闭）。注册默认开放，受限流与双端授权保护，**注册本身不授予跨主机访问权** |
| POST | `/v1/pairings` | Host Bearer | `{ticket?,expiresAt?}`（省略则服务端生成 32 字节票据、TTL≤5min）→ `201 {ticket,expiresAt,host:{name,hostId,fingerprint}}`，票据哈希入库、单次使用 |
| POST | `/v1/pairings/claim` | 无（票据 + 持有证明） | `{ticket,proof,client:{deviceId,name,platform,identityKey}}`（`identityKey` 同样是 base64url(SPKI DER)，`proof` 为基于 `pairingKey` 的 X25519 ECDH + HMAC-SHA256 或 Ed25519 持有证明）→ `201 {requestId,pairingToken,host:{...},verificationCode,expiresAt}`；缺少 `proof` 返回 `400 INVALID_REQUEST`，`proof` 无效返回 `401 PAIRING_PROOF_INVALID`；票据被消费；Host 必须在线，`pair.request` 帧推给 Host。`verificationCode` 仅作 v1 传输兼容字段保留，`/pair` 页面与新授权逻辑不读取、不显示、不参与判定 |
| POST | `/v1/pairings/:requestId/confirm` | `X-Pairing-Token` | 手机确认；Host 已确认则完成配对并 `Set-Cookie`（`Secure; HttpOnly; SameSite=Lax`）→ `{requestId,state,complete,host,expiresAt}` |
| GET | `/v1/pairings/:requestId` | `X-Pairing-Token` | 查询状态。已完成且未签发 cookie 时返回 `Set-Cookie`。仍待决且已过期时返回 `410 PAIRING_EXPIRED` |
| POST | `/v1/pairings/:requestId/reject` | `X-Pairing-Token` | 手机拒绝。仍待决且已过期时返回 `410 PAIRING_EXPIRED` |
| GET | `/v1/hosts` | Device cookie | 只列当前 cookie 授权过且未撤销的 Host |
| POST | `/v1/hosts/:hostId/select` | Device cookie | 切换当前设备会话绑定的已配对 Host → `200 {ok:true,hostId,redirect:"/"}`，并关闭旧 Host 上该设备的活动连接；Host 不存在返回 `404 HOST_NOT_FOUND`，无有效配对关系返回 `403 RELATIONSHIP_NOT_FOUND` |
| DELETE | `/v1/hosts/:hostId/devices/:deviceId` | Device cookie | 撤销关系（仅限本设备），关闭该设备经隧道的活动连接（4004） |
| DELETE | `/v1/hosts/:hostId` | Host Bearer | Host 注销自己的注册：级联删除该 Host 的设备授权、设备会话、配对票据/请求，再删除 hosts 行，返回 `204`；`hostId` 不存在返回 `404 HOST_NOT_FOUND`，凭据与路径不一致返回 `403` |
| GET | `/rc/ping`（已配对且 Host 在线） | Device cookie | 经隧道转发给当前绑定 Host；若请求头带 `x-dsh-check-mux: 1`，节点先用 `mux-probe` 通过 WebSocket Ping/Pong 探测该设备唯一的浏览器主连接，结果通过响应头 `x-dsh-mux`（`alive` 或 `lost`）返回（若探测期间会话绑定失效则移除 `Set-Cookie` 并返回 `401 AUTH_REQUIRED`） |
| GET | `/`、`/pair` | 无 | 配对落地页（`web/index.html`），`no-store` |
| GET | `/hosts` | 无 | 多机切换页（`web/hosts.html`），`no-store` |
| GET | `/rc/manifest.webmanifest`、`/rc/icon-512.png`、`/apple-touch-icon.png` | 无 | 主屏幕添加所需的 Web App manifest 与图标 |
| GET | `/rc/pwa-sw.js` | 可选（Device cookie） | 已配对且目标 Host 在线时经隧道转发至 Host 返回统一 Service Worker；目标 Host 离线时返回 `503` 避免覆盖已安装的 SW；未配对或未绑定时由节点返回轻量兜底脚本（不缓存内容） |

### 配对页（`/pair`）

- 二维码参数保持 `#v=1&ticket=<43 字符>&key=<Host SPKI DER base64url>`；页面只用 `ticket` 发起 claim，用 `key` **在本地**计算目标主机指纹（sha256(SPKI DER) 前 16 字节，按 8 组 4 位大写展示）。
- 页面展示节点名称、节点类型（隧道网关/自建服务器）、目标主机指纹与有效期，操作按钮为「拒绝」与「确认是本机」；**不再显示任何 8 位数字短码**，也不读取 claim 返回的 `verificationCode`。
- 授权条件不变：手机确认 + 电脑端批准 + 指纹核对一致；拒绝、过期、重放（同一票据二次 claim）都不会签发设备 cookie。

### Host 反向隧道（`/v1/tunnel`）

- Host 用注册返回的凭证以 `Authorization: Bearer` 连接 `wss://<node>/v1/tunnel`；10s 内发 `hello`（`hostId`、`version`、`capabilities`，能力取值 `http`/`ws`/`assets`）。同 `hostId` 的新连接以 4001 关闭旧连接。
- 帧：`http.request/body/body.end/cancel`、`http.response/chunk/end/error`、`ws.open/ack/frame/close`、`ping/pong`、`pair.request/approve/reject/complete`；帧头 ≤16 KiB、负载 ≤48 KiB，更大的 body 与 WebSocket 超长消息均由发送端切片、接收端自动重组。
- 配对帧：`pair.request`（Server→Host），`pair.approve`/`pair.reject`（Host→Server），`pair.complete`（Server→Host，配对完成通知精确投递一次）；Host 的决定失败只记日志，不回错误帧。
- 限制：20s ping 心跳 / 60s 失联断开、`bufferedAmount` 1 MiB 高水位背压、每 Host 64 个并发转发、每设备 16 个并发转发。
- 设备流量：已配对设备发往节点的 HTTP/WebSocket 请求由 `tunnel/proxy.ts` 经同一隧道转发给 Host；节点只在隧道断开时拒绝。

### 安全与设计边界

- **节点能看到转发内容**：节点终止 TLS 后代理 HTTP/SSE/WebSocket 流量，节点或隧道运营者可能看到转发给本机的请求与内容；不提供端到端加密。发行方不托管任何节点。
- 不记录：私钥、cookie 明文、配对票据明文、claim token、聊天/审批内容、转发密文正文；日志只写事件名、状态码、耗时、脱敏后的设备标签。
- 持久化只存哈希（Host 凭证、设备会话、票据、claim token）；`<DATA_DIR>/node-identity.json`（`0600`）只存节点身份**公钥**，生成时的私钥不落盘、不出接口、不写日志；`<DATA_DIR>/pairing-key.json`（`0600`）保存节点自身的 X25519 配对持有证明密钥对（私钥仅进程内校验使用，不出接口、不写日志，损坏时拒绝启动）；启动日志只打印 `nodeId`/`nodeFingerprint` 便于运维核对。
- 注册默认开放，但注册本身不授予任何访问权：只有「手机确认 + 电脑批准 + 指纹一致」才产生设备授权；注册与配对均有限流。
- `X-Forwarded-*` 仅在 `TRUST_PROXY=1` 时信任；默认按直连地址限流。
- 全局限流 + 端点级限流（注册、claim、confirm 单独收紧），超限 `429` 并带 `Retry-After`。
- **单实例与转发定位**：`remote-server` 仅承担公网反向隧道与官方界面流量转发，不参与局域网 P2P（局域网 WebRTC 直连由插件端直接在手机浏览器与本机之间协商）；进程内维护在线成员表且 SQLite 为单写者，部署时保持单副本即可（已支持多台 Host 与多台手机接入）。

## 自测

在仓库根目录执行：

```powershell
pnpm install
pnpm --filter dsh-remote-server run typecheck
pnpm --filter dsh-remote-server run build
pnpm --filter dsh-remote-server test
node remote-server/dist/remote-server/src/main.js   # 可用 PORT/DATA_DIR 临时指定
```

`pnpm --filter dsh-remote-server test` 先 `tsc` 构建，再用 `node --test` 运行 `test/*.test.ts` 集成测试（Node 24 类型剥离，测试导入编译产物）。

## 故障排查

- 本机凭据丢失、节点仍保留该 Host 注册（重新注册返回 `409 HOST_ALREADY_REGISTERED`）：**建议先停止自建服务器，再运行 `pnpm --filter dsh-remote-server run admin:reset -- <hostId>`（容器内可执行 `node dist/remote-server/src/tools/reset-host.js <hostId>`），随后重启自建服务器**，以立即断开该 Host 的在线隧道与全部设备会话。该命令会用同一 `DATA_DIR` 直接打开 SQLite 删除该 Host 及级联数据并打印删除行数；若自建服务器仍在运行，它会在该 Host 下一次发送帧或下次心跳校验时发现记录已删除并自动断开。Host 正常运行时可改用 `DELETE /v1/hosts/:hostId`（Host Bearer）自助注销。
- 启动报「节点身份文件已损坏」或「配对密钥文件已损坏」：检查 `DATA_DIR/node-identity.json` 或 `DATA_DIR/pairing-key.json` 是否被截断或手改；优先从备份恢复，不要随意删除 `node-identity.json`（会更换节点指纹）。

## 目录

```
remote-server/
  src/            服务端源码（app、http、tunnel、db、pairing、pairing-key、identity、node-identity、tools/reset-host 运维工具）
  test/           node --test 集成测试（对编译产物运行）
  web/            配对落地页（配对入口 /pair）
  Dockerfile      多阶段构建（node:24-alpine）
  compose.yaml    server + caddy
  Caddyfile       自动 HTTPS 反代（含 Upgrade）
  .env.example    全部环境变量占位示例
```

部署步骤见仓库 `docs/self-host.md`。
