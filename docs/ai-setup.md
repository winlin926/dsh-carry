# 用本地 AI 安装 DSH Carry

先只读检查 `node -v`、`dsh --version` 和 `dsh plugin --profile <profile> list`。确认实际运行的配置名（常见为 `default` 或 `web`），对照[兼容性](../README.zh.md#兼容性)。说明还缺什么，确认用户要用的连接方式后再改动。

1. 插件未安装时，运行 `dsh plugin --profile <profile> add @winlin926/dsh-carry@latest`，重启该实例。
2. 同一 Wi-Fi 下按[快速开始](../README.zh.md#快速开始)配对。电脑端核对设备名后允许。
3. 需要外网时，只检查所选方案需要的工具和面板显示的网关端口（默认 `43128`）。可选 [Tailscale 固定地址](public-access-tailscale.md)、[Cloudflare 隧道](public-access-cloudflare.md)、[Caddy](public-access-caddy.md)、[SakuraFrp](public-access-sakura.md) 或[自建服务器](self-host.md)。远程主机见 [Linux / SSH](remote-linux.md)。
4. 外网就绪后，在「连接与设备」看到「自动选路」再用流量扫码。手机和电脑的安全指纹一致才批准。

安装系统软件、修改防火墙或写配置前需有用户授权。登录、授权和密钥输入交给用户本人。不要在聊天、日志或 Git 中暴露二维码、令牌和 Cookie。
