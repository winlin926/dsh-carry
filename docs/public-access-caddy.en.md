<p>
  <a href="public-access-caddy.md">简体中文</a> · English
</p>

# Connecting via Caddy on a VPS

If you have a cloud VPS with a public IP and a domain (`A`/`AAAA` DNS pointing to the VPS, firewall allowing TCP ports `80` and `443`), **Caddy v2** gives you automatic HTTPS certificates with almost zero config. Choose one of the two architectures below:

| Option | How it works | Extra tunnel client needed on desktop? | Best for |
| --- | --- | --- | --- |
| **Option A (Recommended): `Caddy + remote-server`** | Built-in Docker Compose relay + Caddy; your desktop connects outbound over WSS | **No** | Multi-host sharing, lowest maintenance |
| **Option B: Plain Caddy reverse proxy** | Caddy on the VPS proxies to your computer's port `43128` via `SSH -R`, WireGuard, or self-hosted `frp` | Yes (bring your own tunnel) | Single host without Docker on the VPS, or an existing WireGuard / SSH tunnel |

> **Do not click "Renew" in DSH.** Caddy on your VPS handles all TLS certificates automatically.

---

## Option A: Bundled `remote-server + Caddy` (Recommended)

This repository includes `remote-server/compose.yaml` and `remote-server/Caddyfile`. Running `docker compose up -d --build` deploys both Caddy (automatic HTTPS) and the relay server, so your desktop needs no `ssh` or `frpc` tunnel process.

See the full walkthrough: [**Self-hosted server guide (`self-host.en.md`)**](self-host.en.md).

---

## Option B: Plain Caddy Reverse Proxy (with `SSH -R` / WireGuard / `frp`)

If you only connect a single machine and prefer **not to install Docker or run `remote-server`** on your VPS, forward your VPS back to your computer's gateway port (`43128`) and let Caddy serve HTTPS in front of it.

### 1. Forward VPS Traffic to Desktop Port `43128`

Pick whichever tunnel you already use (target `43128`, **not** DSH's UI port `52728`):

- **SSH reverse tunnel** (uses the built-in `ssh` client, no extra open ports on desktop or VPS):
  ```sh
  ssh -NT -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -R 127.0.0.1:43128:127.0.0.1:43128 <user>@<YOUR-VPS-IP>
  ```
  - **VPS `sshd` settings**: Keep `AllowTcpForwarding yes` (OpenSSH default; otherwise `-R` fails with `administratively prohibited`), and set `ClientAliveInterval 30` and `ClientAliveCountMax 3` in `/etc/ssh/sshd_config` (then reload `sshd`) so dropped connections release remote port `43128` cleanly before reconnects.
  - **Auto-reconnect for unattended use** (with key-based SSH login configured):
    - **Linux / macOS**: Use `autossh` (or wrap it in a `systemd --user` unit with `Restart=always` and `RestartSec=5`):
      ```sh
      AUTOSSH_GATETIME=0 autossh -M 0 -NT \
        -o ExitOnForwardFailure=yes \
        -o ServerAliveInterval=30 \
        -o ServerAliveCountMax=3 \
        -R 127.0.0.1:43128:127.0.0.1:43128 <user>@<YOUR-VPS-IP>
      ```
    - **Windows (PowerShell)**: Use the built-in OpenSSH client in a reconnect loop:
      ```powershell
      while ($true) {
        ssh -NT -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -R 127.0.0.1:43128:127.0.0.1:43128 <user>@<YOUR-VPS-IP>
        Start-Sleep -Seconds 5
      }
      ```
- **WireGuard / mesh VPN**: Point Caddy to `http://<desktop-wireguard-ip>:43128`.
- **Self-hosted `frp`**: Forward a VPS loopback port (e.g., `127.0.0.1:43128`) to desktop `127.0.0.1:43128`.

### 2. Configure `Caddyfile` on the VPS

Add to `/etc/caddy/Caddyfile` (replace `dsh.example.com` and the upstream target with yours):

```caddyfile
{
    email admin@example.com
}

dsh.example.com {
    reverse_proxy 127.0.0.1:43128 {
        flush_interval -1
    }
}
```

Key behaviors in Caddy v2:
- **Automatic HTTPS**: As long as DNS resolves to the VPS and ports `80`/`443` are open, Caddy automatically provisions and renews Let's Encrypt / ZeroSSL certificates and redirects HTTP to HTTPS.
- **Native WebSockets**: `reverse_proxy` proxies WebSocket upgrades out of the box—no manual `Upgrade` header rules needed.
- **Immediate SSE streaming**: Caddy auto-detects `text/event-stream`, and `flush_interval -1` guarantees streaming model responses flush without buffering. If you add `encode gzip zstd`, exclude SSE paths or omit `encode` (the gateway already compresses static text/WS traffic itself).
- **Preserve the `Host` header**: For plain `http://` upstreams (`127.0.0.1:43128`), Caddy passes the original `Host: dsh.example.com` header through by default, which `dsh-carry` checks against your configured public origin. Do **not** override `Host` to `127.0.0.1:43128`: a forwarded request whose `Host` is not the configured public domain is rejected with 403 at the entry point instead of loading the page and then failing pairing, API calls, and WebSockets.

Validate and reload Caddy:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

### 3. Configure DSH and Pair Your Phone

1. Open **Remote Control → Remote Access → Custom domain** and enter `https://dsh.example.com` without a path.
2. Click **Enable** for the first domain. For another domain, click **Add**, then **Use** beside the saved address.
3. Click **Check** to confirm `GET https://dsh.example.com/.well-known/dsh-remote` returns your computer's fingerprint.
4. Back in **Connection & Devices**, scan the QR code once the pairing card shows **Automatic** above it. Use cellular data to verify access from another network. Match the **host fingerprint** on both devices, tap **This is my computer** on your phone, then verify the device name under **Devices** and click **Allow** on your computer.

## Security Boundary

- A paired browser has near-local access to your DSH sessions and workspace; approve only devices you control and revoke devices anytime under **Devices**.
- Caddy terminates TLS on your VPS before forwarding traffic through your tunnel (`SSH -R` / WireGuard keeps the VPS-to-desktop hop encrypted as well); this plugin does not add end-to-end encryption above TLS.
