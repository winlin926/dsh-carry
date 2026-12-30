# Install DSH Carry with a local AI assistant

Start with read-only checks. Run `node -v`, `dsh --version`, and `dsh plugin --profile <profile> list` against the active profile, often `default` or `web`. Check [compatibility](../README.md#compatibility), explain what is missing, and confirm how the user wants to connect before making changes.

1. If needed, run `dsh plugin --profile <profile> add @winlin926/dsh-carry@latest` and restart that instance.
2. On the same Wi-Fi, follow [Quick start](../README.md#quick-start). Check the device name before approving it on the computer.
3. For remote access, check only the selected tools and the gateway port shown in Carry (default `43128`). See [Tailscale](public-access-tailscale.en.md), [Cloudflare](public-access-cloudflare.en.md), [Caddy](public-access-caddy.en.md), [SakuraFrp](public-access-sakura.en.md), or [self-hosting](self-host.en.md). For remote computers, see [Linux / SSH](remote-linux.en.md).
4. When **Connection & Devices** shows **Automatic**, scan over cellular data. Approve only if the security fingerprints match on both screens.

Get authorization before installing system tools, changing firewall rules, or writing configuration. Leave sign-in, access grants, and secret entry to the user. Keep QR codes, tokens, and cookies out of chat, logs, and Git.
