# carry-preview

在**真机手机**上打开本地开发页面，手指戳一下错位的元素、写一句问题，编码 Agent 通过 MCP 直接拿到
精确的 DOM 定位、控制台报错和失败的请求，改完代码手机自动热更新。

```bash
npx carry-preview 5173
```

终端会打印一个二维码。手机扫码即可打开 `localhost:5173`，右下角多出一个半透明批注球。

## 它解决什么

在电脑上按 F12 切到「手机模式」是假手机，测不出：

- iPhone 底部小黑条挡住提交按钮；
- 键盘弹起后页面错位；
- 移动端 Safari / 微信内置浏览器的样式塌陷；
- 接口在真机上 500，而手机浏览器看不到控制台。

过去只能手机截图 → 发给电脑 → 手打描述喂给 AI，AI 常常改错文件。carry-preview 把这套流程变成：

1. 手机扫码打开页面（不改你项目里任何一行代码）；
2. 点一下批注球，再点一下出问题的元素；
3. 写一句「按钮被底部小黑条挡住，点了没反应」并发送；
4. 在 Claude Code / DeepSeek Harness / Codex / Cursor 里说「看下手机批注」，Agent 调 `get_mobile_feedback` 拿到结构化反馈，直接改对文件；
5. 保存后 HMR 热更新，手机上的画面当场变好。

## 接入 Agent（MCP）

在项目根目录启动 carry-preview 后，把 MCP 服务加进你的 Agent：

```json
{
  "mcpServers": {
    "carry-preview": {
      "command": "npx",
      "args": ["-y", "carry-preview@latest", "mcp"]
    }
  }
}
```

`carry-preview mcp` 会从当前目录向上查找 `.carry-preview/state.json`；工作目录不一致时用环境变量
`CARRY_PREVIEW_DIR` 指向状态目录。

暴露两个工具：

| 工具 | 作用 |
| --- | --- |
| `get_mobile_feedback` | 读取未处理的手机批注（选择器、位置、视口与安全区、报错、失败请求、备注） |
| `resolve_feedback` | 修完后标记已处理，之后不再重复返回 |

## 批注里到底有什么

```json
{
  "note": "提交按钮被底部小黑条挡住",
  "target": { "selector": "form > button.primary", "tag": "button", "text": "提交" },
  "rect": { "x": 10, "y": 700, "w": 340, "h": 44 },
  "viewport": { "w": 390, "h": 844, "dpr": 3, "safeArea": { "t": 0, "r": 0, "b": 34, "l": 0 }, "viewportFit": true },
  "console": [{ "level": "error", "text": "TypeError: x is undefined", "at": 1 }],
  "network": [{ "method": "POST", "url": "/api/checkout", "status": 500, "ok": false, "ms": 120 }]
}
```

## 常用参数

```
carry-preview <port> [--listen 5180] [--tunnel auto|tailscale|cloudflare|off]
                     [--upstream 127.0.0.1] [--dir <状态目录>] [--quiet]
```

- 默认同时给出局域网地址（同一 WiFi 直接扫）与公网通道：电脑装了 Tailscale 走 Funnel（固定域名），
  否则用 cloudflared 临时隧道；两者都没有就只给局域网地址。
- 非本机访问需要 URL 里一次性 token，之后写入 HttpOnly cookie。

## 工作原理

```
手机 ──HTTP/WS──> carry-preview(0.0.0.0:5180) ──Host 重写为 127.0.0.1:5173──> 你的 dev server
                     │
                     ├─ HTML 文档：解压 → 注入 /_carry_/overlay.js → 关闭缓存
                     ├─ 其余响应与 WebSocket：逐字节透传（HMR 不受影响）
                     └─ POST /_carry_/feedback → .carry-preview/events.jsonl ← MCP 进程读取
```

关键点：**Host 与 Origin 在代理层被改写**，所以 Vite 的 `allowedHosts`、Next 的 dev origin 校验都
不会拦住隧道域名——这是纯隧道工具做不到的事。

## 安全边界（请读一遍）

- 这是一个**单人本地开发工具**：token 防的是「别人捡到你的二维码」，不是多用户权限体系。
- 它会把你的开发服务暴露到你选择的那条通道上（局域网 / Tailscale / cloudflared）。不要用它暴露生产服务。
- 它注入的脚本在被代理的页面里运行，会读取该页面的 console 与失败请求；输入框的值不会被采集。

## 开发

```bash
npm install
npm run build      # tsc 产出 Node 入口，tsdown 打包 overlay
npm test           # 单元与集成测试
npm run e2e        # 跨进程：CLI → 手机批注 → MCP
```

## Roadmap

- [ ] 批注附带自动截图（页面渲染图）
- [ ] 语音备注的端上转写
- [ ] 团队共享预览链接与评论线程

MIT License.