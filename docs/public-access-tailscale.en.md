[简体中文](public-access-tailscale.md) · English · [Back to the README](../README.md)

# Connect with Tailscale

**Funnel** gives your computer a public HTTPS address. Your phone needs no Tailscale app. **Serve** limits access to authorized devices in your tailnet, so your phone must join it too. Tailscale manages certificates for both modes.

## 3-Minute Tailscale Setup for Beginners (With One-Click Public Access)

### Step 1. Install and sign in

[Install Tailscale](https://tailscale.com/download) on the computer running DSH, sign in, and check that it is connected.

### Step 2. Enable HTTPS

Enable **MagicDNS** and **HTTPS Certificates** in the [DNS console](https://login.tailscale.com/admin/dns).

### Step 3: Allow Funnel in ACLs (~1 min)

If Funnel is blocked, ask an administrator to grant `"attr": ["funnel"]` for the intended device in the existing `nodeAttrs` policy under [Access Controls](https://login.tailscale.com/admin/acls). Skip this step for Serve.

### Step 4. Pair your phone

Open **Remote Control → Remote Access** and click **Enable remote access**. If you just installed Tailscale, open **Tailscale fixed tunnel** and click **Check again**. Confirm the active entry is Tailscale and the status is **Ready**.

When **Connection & Devices** shows **Automatic**, scan over cellular data. Match the host fingerprints, tap **This is my computer** on your phone, then verify the device name and click **Allow** on the computer. Funnel is public. Approve only your own devices.

## Manual forwarding

Skip these commands if one-click setup worked. Use the Carry gateway port shown in the panel (default `43128`). Keep the internal DSH port private.

| Mode | Start | Show address | Stop |
| --- | --- | --- | --- |
| Private | `tailscale serve --bg http://127.0.0.1:43128` | `tailscale serve status` | `tailscale serve off` |
| Public | `tailscale funnel --bg http://127.0.0.1:43128` | `tailscale funnel status` | `tailscale funnel off` |

Enter the resulting `https://<machine>.<tailnet>.ts.net` under **Remote Access → Custom domain**, enable it, and run the check. If Serve fails, check that the phone is on the same tailnet and that another VPN or system proxy is not intercepting `*.ts.net` traffic.
