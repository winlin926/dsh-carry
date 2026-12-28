[简体中文](architecture.md) · English · [Back to the README](../README.md)

# DSH Carry architecture

DSH runs sessions, tools, and file operations on the computer. The phone uses the same web interface. When tracing a connection, identify the computer running the task, the address the phone opened, and the route carrying traffic.

| Runtime | Entry point and output | Responsibility |
| --- | --- | --- |
| DSH host | [src/index.ts](../src/index.ts) → `lib/index.js` | Cordis integration, controller, upstream authentication, gateway, and notifications |
| DSH web client | [src/client/index.tsx](../src/client/index.tsx) → `lib/client.js` | Sidebar and settings slots, desktop panel or mobile control center according to caller identity |
| Remote page | [src/boot/entry.ts](../src/boot/entry.ts) → `lib/boot.js` | Transport, recovery, file links, and touch controls before the DSH client starts |
| Android app | [LaunchRouterActivity](../android/app/src/main/java/com/winlin926/dshcarry/ui/LaunchRouterActivity.kt) → APK | Host selection, GeckoView lifecycle, platform capabilities, and updates |
| Self-hosted relay | [remote-server/src/main.ts](../remote-server/src/main.ts) | Separate Node.js service for identity, pairing relationships, browser sessions, and reverse tunnels |

## From pairing to a session

1. The [controller](../src/host/controller.ts) starts the [Carry gateway](../src/gateway.ts) for the active profile. Forward traffic to the port shown in Carry. Keep the internal DSH listener private.
2. The [pairing service](../src/pairing.ts) grants access after desktop approval. Public pairing also requires matching the target computer’s fingerprint. The app and browser pair separately. Stopping the gateway preserves durable pairings. Revoking a device disconnects it and clears its preview grants.
3. The gateway checks the Host header, origin, and device identity, then proxies HTTP and WebSockets with an internal session. The [management handler](../src/host/manage.ts) reserves connection controls, pairing approvals, and domain configuration for the desktop.
4. The [boot script](../src/boot.ts) runs before the host scripts. After authentication, the gateway checks an ETag for the full HTML and returns 304 if unchanged. The [service worker](../src/browser/worker.ts) can show a cached page while Navigation Preload checks for updates. It reuses versioned assets and excludes pairing, management, and API requests.
5. The [phone panel](../src/client/mobile-session.ts) reads the route and latency from the live session and reuses the current computer and phone state in page memory. New gateways return only the current device and panel data. While the panel is visible, a request with the last revision waits up to 20 seconds for a change. Closing or hiding the panel cancels the wait. Older gateways retain foreground polling.

## Routes and files

- [Connection policy](../android/app/src/main/java/com/winlin926/dshcarry/ui/ConnectionPolicy.kt) filters addresses per saved computer. Automatic allows LAN, public, relay and WebRTC. Both restricted modes use only the selected entry type and disable WebRTC negotiation. Browser choices apply to the current entry, scoped to the site and computer fingerprint.
- [Route checks](../android/app/src/main/java/com/winlin926/dshcarry/ui/RouteProbes.kt) measure allowed entries concurrently and check discovery identities. The browser sends `/rc/ping` separately over the open entry and WebRTC without falling back between them. The app requests a fresh direct sample through the session bridge. Switching still requires an access check.
- The Android computer list reuses the discovery document from each latency check. Only the saved primary address can update computer details. The app probes newly discovered allowed addresses separately and uses the native update check for its update prompt.
- [Host connection](../android/app/src/main/java/com/winlin926/dshcarry/ui/HostConnection.kt) checks candidates concurrently while Gecko and local state initialize. The authenticated HTTPS entry returns the computer fingerprint, addresses and a device-specific LAN grant through `POST /rc/connection`. All network interfaces share the grant. The LAN endpoint must answer a fresh challenge before the app installs the scoped cookie. Older hosts can use independent pairings. Public cookies stay on the public entry. The relay node and selected computer have separate identities. Merging public aliases requires an Ed25519 signature binding the new domain to the computer. Devices without verification support keep separate records.
- Foreground checks run every 30 seconds, sooner on resume, network changes or consecutive slow requests. A new entry normally needs two wins of at least 3 ms and 10%. A drop from at least 500 ms to 50 ms or less can skip the second check. [In-page selection](../src/boot/line-selector.ts) also considers request delay, failures, jitter and transfer rate. Only writes known to be unsent can be retried on another route.
- When the page switches between public transport and WebRTC, the [runtime](../src/remote-runtime.ts) moves only the main DSH connection. Plugins manage their own sockets. DSH follows session events and fills gaps after reconnecting. Carry stops observing the [plugin loader](../src/boot/host-loader.ts) after startup. Shell updates received during reconnection take effect on the next visit. Changing origins still requires navigation. Uploads and uncertain state prevent automatic reloads.
- Returning to the list retains one inactive Gecko tab for up to two minutes. Switching computers, deletion, revocation and memory pressure release it. On pause the app can save the session ID, plain-text draft and reading position under Android Keystore protection for up to a day. [Local recovery](../android/app/src/main/java/com/winlin926/dshcarry/ui/SessionCheckpoint.kt) starts alongside routing. A draft preview requires computer verification. Once the workspace is ready, Carry uses `uiWorkspace.openSession` for listed sessions when available, with a sidebar fallback for older hosts. It fills only an empty composer in the matching session. Carry keeps no separate chat history.
- A [self-hosted relay](self-host.en.md) forwards requests through an [outbound WSS tunnel](../src/service-node.ts) opened by the computer. See the [node protocol (Chinese)](public-node.md) for node and host identities.
- [File previews](../src/workspace-preview.ts) check the real path, file handle, and 48 MiB limit. Sandboxed HTML can load companion resources. Extra files need per-preview approval. Sensitive paths stay blocked.

## Storage and recovery

| Location | State | Operational notes |
| --- | --- | --- |
| `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`, `preferences.json`, `devices.json`, `public-nodes.json`, `service-nodes.json` | The default root is `~/.dsh`. Check the active profile before treating missing devices as data loss. |
| Same profile | `vapid.json`, `push-subscriptions.json`, `boot-reports.jsonl` | Boot reports are size-limited. Review paths and addresses before sharing. Never commit credentials, QR codes, or preview links. |
| Relay `DATA_DIR` | `remote-server.sqlite`, `node-identity.json`, `pairing-key.json` | Preserve the database, identity, and pairing key together using the deployment guide. |
| Phone | Browser or GeckoView site data, stored hosts, and route memory | Clearing site data can require pairing again. Changing connection modes does not revoke authorization. |

[Build configuration](../tsdown.config.ts) · [Android regression guide (Chinese)](android-regression.md) · [Release workflow](../.github/workflows/publish.yml)
