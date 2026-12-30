<p>
  <a href="remote-linux.md">简体中文</a> · English
</p>

# Using DSH Carry on a Remote Linux Server (via SSH)

If you run DeepSeek Harness on a headless Linux box, GPU node, cloud dev machine, or WSL instance that you normally reach over SSH, you do **not** need a desktop GUI on the server—and you should **not** expose the DSH web port directly to the internet.

Instead, open a temporary local SSH port forward (`ssh -L`) from your laptop during setup to use the full desktop Remote Control panel. Once your phone is paired over a public entry, you can close SSH and put your laptop to sleep while your phone keeps controlling DSH on the server.

```text
During setup / device approval (temporary):
  Local browser ──ssh -L──▶ Remote 127.0.0.1:<DSH-port> (full admin panel)

Daily use (after closing SSH):
  Phone browser / Android app ──HTTPS public entry──▶ Remote 127.0.0.1:43128 (Carry gateway) ──▶ Remote DSH
```

---

## Step 1: Install the Plugin and Keep `dsh web` Running

SSH into your Linux server, confirm Node.js and DSH meet the [compatibility requirements](../README.md#compatibility), and install the plugin (replace `default` with your profile name if needed):

```sh
dsh plugin --profile default add @winlin926/dsh-carry@latest
```

Start `dsh web` inside `tmux` (or `screen` / `systemd --user`) so it survives when your SSH session disconnects:

```sh
tmux new -s dsh
dsh web
```

Note the local URL and port printed in the terminal (for example `http://127.0.0.1:52728/...`). Press `Ctrl+B` then `D` to detach from `tmux` while leaving DSH running.

> **Planning to use one-click Tailscale Funnel on Linux?**  
> A non-root Linux user needs local Tailscale operator permission to configure Funnel. Run this once on the server:
> ```sh
> sudo tailscale set --operator=$USER
> ```

---

## Step 2: Open the Admin Panel from Your Computer via `ssh -L`

In a new terminal on your **local computer**, forward the remote DSH port to your local loopback address (replace `52728` with the port printed in Step 1):

```sh
ssh -N -L 52728:127.0.0.1:52728 <user>@<server-ip>
```

> If local port `52728` is already busy on your laptop, pick any free local port (for example `-L 15272:127.0.0.1:52728`) and change only the port number in the URL you open locally.

Open the authenticated `dsh web` URL from Step 1 in your **local browser**:

- Traffic arrives at the server over `127.0.0.1`, satisfying Carry's loopback and same-origin host-only checks.
- You get the complete **Remote Control** admin panel (enable connection, set up remote access, verify host fingerprints, approve pairings, and revoke devices) without exposing the DSH host port publicly.

---

## Step 3: Enable Remote Access and Pair Your Phone

Because a remote server is rarely on the same Wi-Fi as your phone, skip the **Same Wi-Fi only** QR code and configure a public entry right away:

1. In your local browser, open **Remote Control → Connection & Devices** and click **Enable remote control**.
2. Switch to **Remote Access** and pick the tunnel that fits your server:
   - **Stable free URL (recommended):** With Tailscale installed and signed in, click **Enable remote access** (see the [Tailscale guide](public-access-tailscale.en.md)).
   - **Quick no-account trial:** With `cloudflared` installed, click **Enable remote access** for a temporary link (see the [Cloudflare Tunnel guide](public-access-cloudflare.en.md)).
   - **Own domain or VPS:** Configure a [Custom domain (Caddy / `SSH -R` / FRP)](public-access-caddy.en.md) or connect to your [Self-hosted server](self-host.en.md).
3. Once **Remote Access** shows **Ready**, return to **Connection & Devices**, wait for **Automatic** to appear above the QR code, and scan it with your phone browser or the Android app.
4. Match the **security fingerprint** shown on both screens, tap **Confirm Match** on your phone, then verify the device name under **Devices** and click **Allow** in your local browser.

---

## Step 4: Disconnect SSH and Control the Server from Your Phone

Once paired, press `Ctrl+C` to stop the local `ssh -L` forward—you can close your laptop completely:

- As long as `dsh web` keeps running inside `tmux` or `systemd` on the server, your phone stays connected to continue sessions, approve tools, browse server directories, and preview files.
- You only need to re-open `ssh -L` later when approving a new device, changing public domains, or revoking another device.

---

## Troubleshooting

**Getting 403 / "host authentication and local connection required" in the panel?**  
Make sure your browser is opening the `ssh -L` loopback URL (`http://127.0.0.1:<port>` or `http://localhost:<port>`), not the server's public IP or a reverse-proxied DSH host port.

**One-click Tailscale Funnel reports local permission denied on Linux?**  
Run `sudo tailscale set --operator=$USER` once on the server and try again. If it still reports an ACL block, add `attr: ["funnel"]` in your Tailscale Admin Console per the [Tailscale guide](public-access-tailscale.en.md#step-3-allow-funnel-in-acls-1-min).

**Phone disconnects right after you close SSH?**  
`dsh web` was likely started directly inside your interactive SSH shell and received `SIGHUP` on exit. Run it inside `tmux`, `screen`, or `systemd --user` (with `loginctl enable-linger $USER`).

**"Keep computer awake" shows unavailable on Linux?**  
Expected on headless servers and containers without `systemd-inhibit` / desktop power management—servers do not idle-sleep anyway, and all other remote features work normally.
