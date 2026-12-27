<p>
  <a href="self-host.md">简体中文</a> · English
</p>

# Self-Hosted Server Guide (`remote-server`)

`remote-server/` is the self-hosted server (public relay) bundled with `dsh-carry`. It pairs your phones with your desktop DSH instances and relays encrypted-in-transit HTTP, SSE, and WebSocket traffic across networks without opening any inbound ports on your desktop.

**Trust boundary:** HTTPS/WSS protects traffic between your phone and the relay, and between your computer and the relay. Because the relay terminates TLS to proxy requests, whoever operates the relay server can inspect forwarded payloads. This plugin does not provide end-to-end encryption on top of the relay, and the project maintainers host no public nodes.

**Data handling:** The relay never holds your computer's or phone's private keys, never writes chat messages or tool approvals to disk, and redacts sensitive fields (`token`, `ticket`, `cookie`, `authorization`, `identityKey`, `ciphertext`) in logs.

## 1. Prerequisites

- A Linux VPS with a public IP address (1 vCPU / 1 GiB RAM is plenty).
- A domain name (e.g. `relay.example.com`) with `A`/`AAAA` DNS records pointing to that VPS.
- Firewall rules allowing inbound TCP ports:

| Port | Protocol | Purpose |
| --- | --- | --- |
| `80` | TCP | ACME HTTP-01 certificate validation & HTTPS redirect |
| `443` | TCP | HTTPS & WSS `/v1/tunnel` (reverse tunnel from Host) |

- Docker Engine 24+ and Docker Compose v2.
- **Single-instance deployment:** Live tunnel routing tables stay in memory and storage uses single-writer `node:sqlite`. One `remote-server` container can already serve multiple computers and phones—do not scale `remote-server` to multiple replicas.

## 2. Deployment

```sh
git clone https://github.com/winlin926/dsh-carry.git dsh
cd dsh/remote-server
cp .env.example .env
```

Edit `.env` and set at least:

- `SITE_ADDRESS`: your domain, e.g. `relay.example.com`
- `PUBLIC_ORIGIN`: `https://` + the same domain
- `ACME_EMAIL`: email address for Let's Encrypt certificate notices
- *(Optional)* `NODE_NAME`: friendly display name shown in DSH (defaults to `My Public Node` in `.env.example`)

Start the stack (`remote-server` + `caddy`):

```sh
docker compose up -d --build
docker compose ps
```

Caddy automatically obtains a Let's Encrypt TLS certificate on first start once DNS has propagated and ports `80`/`443` are reachable (usually within a few dozen seconds).

**Open registration safety:** `POST /v1/hosts` requires no shared token. It is protected by per-origin/IP rate limits and two-sided pairing approval—registering a host grants zero access to any other host's sessions or files. Do **not** add a shared secret token in `.env`.

**Node identity:** On first startup, `remote-server` generates an Ed25519 identity and saves only its public key at `/data/node-identity.json` (mode `0600`, inside the `data` volume; private key is discarded immediately). Keep `/data/node-identity.json` intact across upgrades—deleting or overwriting it changes your node fingerprint and forces every desktop that added your node to re-confirm it.

## 3. Health & TLS Verification

Run these three commands from another machine (omit `-k` so `curl` verifies your real Let's Encrypt certificate chain):

```sh
curl -fsS https://relay.example.com/healthz
curl -fsS https://relay.example.com/v1/config
curl -fsS https://relay.example.com/.well-known/dsh-remote
```

- `/healthz` returns `{"ok":true,"version":"..."}`.
- `/.well-known/dsh-remote` returns the v2 discovery document containing `"protocol": 2`, `"kind": "service"`, and `node` (`id`, 32-char lowercase hex `fingerprint`, and base64url `publicKey`).
- `/v1/config` returns the same public metadata plus the public `pairingKey` used for pairing proofs; no private keys are exposed.

> Repository CI runs HTTP smoke checks inside an isolated local container; always run the three `https://` checks above against your live domain after initial setup or domain changes.

## 4. Connect Your Computer and Phone

1. Open **Remote Control → Remote Access → Self-hosted server** in DSH. Enter `https://relay.example.com` under **Self-hosted server URL**, click **Add**, and verify that the displayed node fingerprint matches your relay.
2. Click **Connect** beside the server. Once ready, go back to **Connection & Devices**; the pairing card shows **Automatic** above the QR code (`https://relay.example.com/pair#v=1&ticket=...&key=...`).
3. Scan the code over cellular data or another Wi‑Fi network. Match the **target computer fingerprint** on the phone page with the fingerprint shown in the pending request under **Devices** on your computer. Tap **This is my computer** on your phone, then verify the device name under **Devices** and click **Allow** on your computer. Both confirmations must arrive before the ticket expires (≤5 minutes). If your connection drops, stay on the pairing page to retry.

Multiple computers can share the same `remote-server` instance; each Host's devices, pairings, and tunnel traffic remain strictly isolated.

### Multi-host switcher (`/hosts`)

Once the same phone is paired with multiple computers on the same relay, visit `https://relay.example.com/hosts` directly, or open **Settings → Remote Control** on your phone and tap **Switch computer →** under **Computer** to switch to another online computer. If your currently bound computer is offline and you have other paired computers on the relay, opening `/` automatically redirects to `/hosts`.

In a phone browser that supports this feature, open the relay page and choose **Add to Home Screen** from the browser menu. Shortcuts added from the pairing page or `/hosts` launch the relay root `/`; the page shown there depends on the device's pairing and host-binding state. To add from the relay pairing page or `/hosts`, upgrade and rebuild `remote-server` to `0.11.0` or later (see §6); existing node data, fingerprints, and pairings are preserved.

<p align="center"><img src="../assets/relay-hosts.png" width="360" alt="Self-hosted server /hosts multi-host switcher on mobile" /></p>

## 5. Backup & Restore

The Docker `data` volume holds `node-identity.json`, `pairing-key.json` (the relay's X25519 pairing-proof keypair, including its private key), and `remote-server.sqlite`. Losing or replacing `pairing-key.json` invalidates in-progress pairing claims, and every backup must treat the volume as private data. Stop `remote-server` cleanly before backing up SQLite so WAL files stay consistent:

```sh
docker compose stop remote-server
docker run --rm -v dsh-remote-server_data:/data:ro -v "$PWD:/backup" alpine tar czf /backup/data.tgz -C /data .
docker compose start remote-server
```

To restore, stop `remote-server`, unpack the archive into an empty `data` volume, and start it again. Treat backups as private runtime data.

## 6. Upgrade

```sh
git pull
cd remote-server
docker compose up -d --build
```

Your existing `data` volume (`node-identity.json` and SQLite database) and `caddy_data` certificates are preserved, so **upgrading does not change your node fingerprint**. Database migrations run automatically and idempotently on startup.

**Upgrading to 1.1.0:** the relay tunnel protocol is now v2 and pairing claims require a device possession proof. Upgrade the `dsh-carry` plugin and `remote-server` to `1.1.0` or later together and rebuild the container; old plugins or old relays are not interoperable (connections fail or report an unsupported protocol). Existing `node-identity.json`, `pairing-key.json`, and `remote-server.sqlite` stay in the data volume, so node fingerprints, pairings, and settings are preserved.

**Newer relays and older plugins:** once a relay requires signed host registration, an older desktop plugin's first registration attempt may only show a generic `HTTP 426` error (already released clients cannot display a more specific upgrade message). Update the `dsh-carry` plugin on the computer and retry. Existing valid credentials keep working, and phones need no action.

## 7. Revoking Devices & Unregistering

- **Revoke a phone**: On the phone, open **Remote Control → This Phone**, tap **Disconnect & unpair this phone**, then **Unpair**; or on the computer, open **Devices** in Remote Control and click the revoke action for that device. Revoking immediately disconnects the device and notifies the self-hosted server to drop the corresponding node relationship. The node API `DELETE /v1/hosts/:hostId/devices/:deviceId` (device cookie) lets a device revoke its own relationship with a Host.
- **Remove a self-hosted server from DSH**: The plugin calls `DELETE /v1/hosts/:hostId` using the Host's bearer credential to cascade-delete its devices, sessions, and pairing requests. If the relay was temporarily unreachable and re-adding hits `409 HOST_ALREADY_REGISTERED`, stop the relay, purge that host row (then restart the relay):
  ```sh
  docker compose stop remote-server
  docker compose run --rm remote-server node dist/remote-server/src/tools/reset-host.js <hostId>
  docker compose start remote-server
  ```
- **Shut down completely**: `docker compose down` preserves `data` and certificates; `docker compose down -v` **deletes all volumes permanently**.

## 8. Security Summary

- The relay terminates TLS and forwards HTTP/SSE/WebSocket frames (with automatic fragmentation/reassembly for large bodies and oversized WebSocket messages); tunnel protocol v2 adds high/low-water flow control for HTTP requests, responses, and WebSockets (with a 64 MiB defensive HTTP ceiling). Do not treat the relay operator as blind to forwarded content.
- Credentials, pairing tickets, and session cookies are stored only as SHA-256 hashes. Host and phone private keys stay solely on your devices; the relay keeps its own X25519 pairing-proof keypair in `pairing-key.json` (mode `0600`, atomic write, startup fails on corruption without rebuilding) solely to verify pairing claims.
- Device cookies are `Secure; HttpOnly; SameSite=Lax` and bound to `PUBLIC_ORIGIN`; write routes enforce `Origin` validation and per-route rate limits; `X-Forwarded-*` headers are trusted only when `TRUST_PROXY=1`.
- `remote-server` strictly handles public `/v1/tunnel` relaying and official UI traffic; LAN WebRTC direct connections are negotiated directly between your phone browser and desktop gateway.
