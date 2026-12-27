<p>
  <a href="public-access-sakura.md">简体中文</a> · English
</p>

# Connecting via SakuraFrp (Mainland China FRP)

> **Regional note:** [SakuraFrp (`natfrp.com`)](https://natfrp.com/) is a mainland China FRP service that requires a local account and RMB real-name verification. If you are outside mainland China, [Cloudflare Tunnel](public-access-cloudflare.en.md), [Tailscale](public-access-tailscale.en.md), or [Caddy on a VPS](public-access-caddy.en.md) are usually much easier.

This walkthrough covers Windows + `dsh-carry` + SakuraFrp from scratch without a VPS. You can adapt the same approach to any FRP provider that supports custom domains, HTTP + HTTPS tunnels, and local TLS certificates—the goal is forwarding both HTTP (`80`) and HTTPS (`443`) to `127.0.0.1:43128` on your computer.

> **Not sponsored:** SakuraFrp is simply a setup the author used directly; this project has no sponsorship or commercial relationship with SakuraFrp, domain registrars, or Cloudflare.

## Prerequisites

- A Windows computer running DSH with `dsh-carry` installed.
- A domain whose DNS records you control.
- A SakuraFrp account supporting custom domains with both HTTP and HTTPS tunnels (at least 2 available tunnels) and its Windows launcher.
- A phone with cellular data to verify access from another network.

*(Check renewal prices, TLD restrictions, and mainland ICP filing requirements if picking mainland nodes.)*

## Step 1: Prepare Your Domain & DNS

Register a domain (or reuse an existing one—e.g. subdomain `dsh2.yourdomain.com`) and pick a DNS host (such as Cloudflare DNS or your registrar's DNS).

*(If you prefer not to buy a domain, use **Remote Access → Enable remote access** instead—see the [3-minute Tailscale beginner guide](public-access-tailscale.en.md#3-minute-tailscale-setup-for-beginners-with-one-click-public-access).)*

## Step 2: Create Two Tunnels in SakuraFrp

1. Sign in at [SakuraFrp](https://natfrp.com/) and complete verification, ensuring your account allows at least **2 tunnels**.
2. Download the Windows SakuraFrp launcher and bind your console access key (keep your key private).
3. Create **Tunnel 1**: type **HTTPS (Auto HTTPS)**, node supporting custom domains, local IP `127.0.0.1`, local port **`43128`**, custom domain `dsh2.yourdomain.com`.
4. Create **Tunnel 2**: type **HTTP**, using the same node, local IP `127.0.0.1`, local port **`43128`**, and custom domain `dsh2.yourdomain.com`. *(You need one HTTP tunnel and one HTTPS tunnel—not two HTTPS tunnels.)*
5. Start both tunnels in the Windows launcher and enable auto-start.

> **Check the port:** `43128` is `dsh-carry`'s public gateway port. Do **not** point tunnels to DSH's own UI port (`52728`).

*(Seeing "target connection failed" before turning on Remote Control in DSH is expected.)*

## Step 3: Add DNS Record

In your DNS provider, create a `CNAME` record for `dsh2.yourdomain.com` pointing to the node domain assigned in the SakuraFrp console:

- **Type**: `CNAME`
- **Name**: `dsh2`
- **Target**: `<assigned-frp-domain>`
- **Proxy (if using Cloudflare DNS)**: **DNS only (grey cloud)** — do not enable the orange proxy cloud here, or HTTP-01 challenge validation and FRP routing may break.

## Step 4: Set the Domain and Request Certificate in DSH

1. Open **Remote Control** in DSH on your computer.
2. Open **Remote Control → Remote Access → Custom domain** and enter `https://dsh2.yourdomain.com` without a path.
3. Click **Enable** for the first domain. For another domain, click **Add**, then **Use** beside the saved address.
4. Click **Renew** beside the certificate status. The plugin uses the HTTP tunnel for the Let's Encrypt HTTP-01 challenge and writes the certificate to `C:\ProgramData\SakuraFrpService\FrpcWorkingDirectory` by default. If issuance fails, check the tunnels, CNAME and forwarding port.
5. When the panel asks you to reload the tunnel or proxy client, **reload the HTTPS tunnel** in the SakuraFrp launcher so `frpc` loads the new certificate.

## Step 5: Verify From Your Phone

1. Click **Check** again in DSH and verify the reachability check passes.
2. Back in **Connection & Devices**, scan the QR code once the pairing card shows **Automatic** above it. Use cellular data to verify access from another network.
3. Match the **host fingerprint** on both screens, tap **This is my computer** on your phone, then verify the device name under **Devices** and click **Allow** on your computer.
4. When DSH reports that it has renewed the certificate, reload the HTTPS tunnel in the SakuraFrp launcher.

## Security & Cost Boundary

- A paired browser has near-local control of DSH; approve only devices you trust and revoke devices anytime under **Devices**.
- Because the FRP node terminates TLS and forwards traffic, FRP operators can inspect forwarded requests; this plugin does not add end-to-end encryption above TLS. Use providers you control or trust. Domain and FRP fees/quotas are set by each provider.
