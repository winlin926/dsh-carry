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

## Routes and files

- [Android automatic routing](../android/app/src/main/java/com/winlin926/dshcarry/ui/LanEntryPolicy.kt) checks addresses for the same host in parallel at launch and uses the first to pass identity and authorization checks. It skips revoked addresses and keeps public cookies off HTTP.
- On a local network, the app compares LAN, public and self-hosted routes when the network changes, on resume and every 30 seconds in the foreground. It includes the active WebRTC latency when applicable. A change of address requires two checks showing at least 3 ms and 10% lower latency, followed by authorization. The app keeps the page open during uploads, when drafts or attachments cannot be restored, or when the page state is unknown. A working manual choice takes priority.
- A [public connection](../src/boot/line-selector.ts) can switch to direct WebRTC. The [transport](../src/boot/direct-transport.ts) retries only uncancelled GET and HEAD requests to avoid repeating writes.
- A [self-hosted relay](self-host.en.md) forwards requests through an [outbound WSS tunnel](../src/service-node.ts) opened by the computer. See the [node protocol (Chinese)](public-node.md) for node and host identities.
- [File previews](../src/workspace-preview.ts) check the real path, file handle, and 48 MiB limit. Sandboxed HTML can load companion resources. Extra files need per-preview approval. Sensitive paths stay blocked.

## Storage and recovery

| Location | State | Operational notes |
| --- | --- | --- |
| `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`, `preferences.json`, `devices.json`, `public-nodes.json`, `service-nodes.json` | The default root is `~/.dsh`. Check the active profile before treating missing devices as data loss. |
| Same profile | `vapid.json`, `push-subscriptions.json`, `boot-reports.jsonl` | Boot reports are size-limited. Review paths and addresses before sharing. Never commit credentials, QR codes, or preview links. |
| Relay `DATA_DIR` | `remote-server.sqlite`, `node-identity.json`, `pairing-key.json` | Preserve the database, identity, and pairing key together using the deployment guide. |
| Phone | Browser or GeckoView site data, stored hosts, and route memory | Clearing site data can require pairing again. Resetting a route preference does not revoke authorization. |

[Build configuration](../tsdown.config.ts) · [Android regression guide (Chinese)](android-regression.md) · [Release workflow](../.github/workflows/publish.yml)
