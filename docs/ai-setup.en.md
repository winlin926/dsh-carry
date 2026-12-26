# dsh-carry AI Auto-Check & Setup Guide

> This guide is written for local AI assistants (DSH, Claude Code, Cursor, Codex, etc.). Follow the sequence strictly: **read-only check → plain-language summary & route confirmation → follow the matching doc → verify**.

## Step 1: Read-only environment check (do NOT modify or install anything)

Run the **read-only** commands for the user's OS to inspect their current setup and port availability:

### Windows (PowerShell)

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

### macOS / Linux (Bash / Zsh)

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

> This build supports DSH `0.2.x` from `0.2.2-rc.1` (Node.js `>=24.9.0`), plus `0.3.x` including the `0.3.0` release candidates, `0.4.0-alpha.1` and `0.4.0-rc.1` (Node.js `^24.22.3 || >=26.13.1`). Check the installed plugin’s `engines.dsh` range before upgrading. If additional profiles exist (such as `web`), run `dsh plugin --profile <profile> list` to check whether `@winlin926/dsh-carry` is already installed.

## Step 2: Report in plain language and recommend the shortest path

Summarize what you found in **3–5 plain sentences**:
1. What is already on the machine (Node/DSH versions, plugin status, Tailscale/cloudflared/Caddy/Docker status, whether port `43128` is free).
2. What is missing (e.g., older Node, plugin not installed, or tunnel tool not signed in).
3. Recommend the simplest path based on the findings and **wait for user confirmation before taking action**:
   - Tailscale installed and signed in → Recommend **Enable remote access** (instant stable `*.ts.net` URL).
   - Only `cloudflared` installed → Use **Enable remote access** for a temporary tunnel, or suggest installing Tailscale for a permanent URL.
   - No public tools installed → Ask whether they want **same-Wi‑Fi LAN only** first, or **remote access away from home** (and if so, whether they already have a domain or VPS).

## Step 3: Route to existing repository guides

Once confirmed, read and follow the exact guide for the chosen path rather than guessing steps:

| Use case | Recommended path | Guide |
| --- | --- | --- |
| Same-Wi‑Fi LAN only | Install plugin, click Enable, then scan the QR code | No extra guide needed (see command below) |
| No domain or VPS (one-click) | Tailscale Funnel (recommended) or `cloudflared` quick tunnel | [Tailscale guide](public-access-tailscale.en.md) |
| Existing Cloudflare domain | Cloudflare Tunnel (`cloudflared` fixed domain) | [Cloudflare Tunnel guide](public-access-cloudflare.en.md) |
| Existing cloud server (VPS) | Caddy auto-HTTPS reverse proxy (with `SSH -R`, etc.) or deploy `remote-server` | [Caddy VPS guide](public-access-caddy.en.md) / [Self-hosted server guide](self-host.en.md) |
| Remote Linux / GPU server (over SSH) | Keep `dsh web` running remotely, open the panel locally via `ssh -L` to pair | [Remote Linux / SSH guide](remote-linux.en.md) |
| Mainland China without VPS | SakuraFrp tunnel | [SakuraFrp guide](public-access-sakura.en.md) |

**Key constraints (must follow):**
- Install command: `dsh plugin --profile <profile> add @winlin926/dsh-carry@latest` (`<profile>` is usually `default` or `web`).
- Reload DSH if the panel is missing after installation. After a panel update, restart only when prompted.
- Keep the public gateway fixed port at **`43128`**—do not change it arbitrarily, as one-click tunnels and guide commands assume `43128`.

## Step 4: Safety guardrails (mandatory)

- **No unapproved system changes**: Never install system packages, alter global firewall rules, or write unconfirmed config files without explicit user approval.
- **Stop for interactive/sensitive steps**: When any of the following is needed, give clear instructions and **pause for the user to do or provide it**:
  - Signing into Tailscale, Cloudflare, or SakuraFrp;
  - Editing Tailscale ACLs (e.g., adding `attr: ["funnel"]`);
  - Entering a custom domain, VPS IP, SSH credentials, or relay tokens/secrets.
- **Never fabricate or commit secrets**: Never invent domains, tokens, or fingerprints, and never commit credentials or local configs to Git.

## Step 5: Post-install verification checklist

Ask the user to confirm all three items:
1. After restarting DSH, **Remote Control** appears in the sidebar and generates a pairing QR code after clicking **Enable**.
2. For LAN: scan on the same Wi‑Fi, verify the device name under **Devices** on the computer, and click **Allow** to open the session.
3. For public access: **Remote Access** shows **Ready**; back in **Connection & Devices**, the pairing card shows **Public** above the QR code. Scanning over cellular opens the **host fingerprint verification** page with matching fingerprints on both screens.
