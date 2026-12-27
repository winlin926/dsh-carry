# 公网节点发现协议

插件接受 `https://host[:port]`，拒绝用户信息、额外路径、查询和片段。`gateway` 指向一台电脑的 Carry 网关，复用主机身份。`service` 是多台电脑可共用的自建服务器，拥有独立身份。

**信任范围**　HTTPS/WSS 分段保护传输。终止 TLS 的运营者可能看到请求和内容。Carry 不提供端到端加密或托管节点。

## 发现端点

`GET /.well-known/dsh-remote` 精确匹配，公开访问。客户端省略 Cookie 和 Referer，默认超时 5 秒，拒绝重定向。服务端以 `200`、`application/json`、`Cache-Control: no-store` 返回以下字段。`HEAD` 返回相同的头和空正文。响应不得包含凭据、设备列表、配对状态或内部路径。

| 字段 | 约束 |
| --- | --- |
| `protocol` | 数字 `2`。旧节点可用 `1` |
| `kind` | `gateway` 或 `service` |
| `name` | 1–64 个 Unicode 码点，排除 C0 控制符和 DEL，仅用于展示 |
| `version` | 1–32 个 ASCII 字符，以字母或数字开头，其余可含 `.`、`+`、`_`、`-` |
| `capabilities` | 数组，必含 `pairing`，可含 `official-ui`。兼容旧值 `cache`，拒绝未知值 |
| `node.publicKey` | v2 的 Ed25519 公钥，SPKI DER 编码后转为无填充 base64url |
| `node.id` | 公钥 DER 的 SHA-256 摘要，无填充 base64url，43 字符 |
| `node.fingerprint` | 同一摘要前 16 字节的小写十六进制，32 字符 |

v2 客户端用公钥核验身份和指纹。网关为旧客户端附带同值的 `hostId` 和 `fingerprint`，自建服务器省略这两个别名。v1 只用这两个扁平字段。可选 `routes` 提供候选线路，`appCompatibility` 提供 Android 版本提示。

[字段定义](../src/remote/node-api.ts) · [客户端解析](../src/public-node.ts) · [网关响应](../src/gateway/routes.ts) · [自建服务器响应](../remote-server/src/http/routes/discovery.ts)

## 身份变化

- v1 升级到 v2 时，原有 ID 和指纹均匹配才自动升级。已确认的 v2 节点拒绝降级。
- 身份变化时保留原身份和待确认身份，暂停使用。电脑端确认后重新探测。探测失败保留刚确认的身份，再次变化则需再次确认。
- [节点配置](../src/public-node-config.ts)读取 `public-nodes.json` v1/v2，按 v2 原子写入。首次迁移的旧地址只作为候选项。文件损坏时保留原文件并报错。

## 探测错误

调用方使用 `code` 判断错误，`message` 用于展示。

| code | 触发条件 |
| --- | --- |
| `not-https` | 地址不是 `https:` |
| `bad-url` | 地址无法解析、为空、带账号密码、带路径/查询/锚点 |
| `unreachable` | DNS/连接失败、超时（5 秒） |
| `redirect` | 发现请求返回任何 3xx |
| `bad-tls` | TLS 握手或证书校验失败（自签、过期、域名不匹配等） |
| `bad-protocol` | `protocol` 不是数字 1 或 2 |
| `bad-kind` | `kind` 不是 `gateway`/`service` |
| `bad-capability` | `capabilities` 形状错误、含未知能力或缺 `pairing` |
| `bad-identity` | v1 扁平 `hostId`/`fingerprint` 非法；v2 `node` 缺失、字段非法、公钥无法解码或 sha256 自校验不符 |
| `bad-response` | 非 200、非 JSON 对象、`name`/`version` 非法 |

<a id="7-配对"></a>

## 配对

网关二维码使用 `<origin>/pair#pair=<票据>`，自建服务器使用 `<origin>/pair#v=1&ticket=<票据>&key=<主机公钥>`。片段中的 `v` 表示票据格式。手机提交前清除地址栏片段。

局域网配对由电脑批准。公网配对还要在手机核对**目标电脑**的指纹，显示为 8 组 4 位大写十六进制。旧 `verificationCode` 仅供传输兼容。拒绝、过期或重复认领的票据不能签发授权。若提交结果不明，先在电脑拒绝旧请求，再刷新二维码。

自建服务器从 1.1.0 起要求配对认领提供设备持有证明：`GET /v1/config` 额外发布 `pairingKey`（X25519 SPKI DER 的 base64url 公钥）；`POST /v1/pairings/claim` 的请求体必须包含 `proof`（规范 base64url，长度上限 512）。签名内容为 UTF-8 字节 `DSH-RELAY-PAIR-PROOF\0v=1\0<ticket>\0<deviceId>\0<identityKey>`：X25519 设备身份使用 ECDH 共享密钥计算 HMAC-SHA256，Ed25519 设备身份直接签名。自建服务器在消费票据前校验，失败返回 401 `PAIRING_PROOF_INVALID`；非法身份公钥仍返回 400 `INVALID_IDENTITY_KEY`。

## 自建服务器

主机通过 `POST /v1/hosts` 注册。注册凭据只管理本机，访问设备、会话和隧道按 `host_id` 隔离。隧道 `hello` 声明 `tunnelProtocol: 2`，不兼容时以 `4002` 关闭。流控与 WebSocket 子协议见[隧道协议](../src/remote/tunnel-protocol.ts)。

升级时一并保留 `node-identity.json`、`pairing-key.json` 和 `remote-server.sqlite`。详见[部署与恢复](self-host.md)。
