[简体中文](architecture.md) · English · [Back to the README](../README.md)

# DSH Carry architecture

This guide follows the v1.3.0 codebase. For installation, see [Quick start](../README.md#quick-start). When tracing a request, distinguish **the computer running the task**, **the address the phone opened**, and **the route carrying traffic now**. They can change independently.

## 1. Components and runtime boundaries

DeepSeek Harness (DSH) owns the sessions, tools, and workspace on the computer. Carry serves the same DSH web interface to the phone, authorizes devices, forwards requests, and adds mobile interactions. The Android app supplies host management, navigation, file selection, and background alerts. Only self-hosted deployments need `remote-server`.

```mermaid
flowchart TB
  App["Android · GeckoView"] --- Web["DSH Web UI + Carry boot.js"]
  Browser["Browser / PWA"] --- Web
  Web -->|LAN HTTP/HTTPS| GW
  Web -->|HTTPS| Tunnel["Funnel / Cloudflare / reverse proxy"]
  Tunnel --> GW
  Web -->|HTTPS| Relay["remote-server · /hosts"]
  Web <-->|WebRTC DataChannel| Peer
  subgraph PC["DSH host"]
    Agent["ServiceNode"] -->|outbound WSS| Relay
    Agent -->|loopback| GW
    Peer["Direct bridge"] -->|loopback| GW
    GW["Gateway"] -->|HTTP / WS| DSH["DSH WebServer"]
    GW -->|device| M["Manage handler"]
    UI["Desktop panel"] -->|local| M
    M --> C["HostController"]
    C -.->|lifecycle| GW
  end
```

Solid lines show communication paths. The dotted line indicates lifecycle control. The computer initiates the outbound WSS connection to the relay, then traffic flows both ways. WebRTC is optional after pairing. Discovery, signaling, and legacy paths are omitted.

| Runtime | Entry point and output | Responsibility |
| --- | --- | --- |
| DSH host | [src/index.ts](../src/index.ts) → `lib/index.js` | Cordis integration, controller, upstream authentication, gateway, and notifications |
| DSH web client | [src/client/index.tsx](../src/client/index.tsx) → `lib/client.js` | Sidebar and settings slots, desktop panel or mobile control center according to caller identity |
| Remote page | [src/boot/entry.ts](../src/boot/entry.ts) → `lib/boot.js` | Transport, recovery, file links, and touch controls before the DSH client starts |
| Android app | [LaunchRouterActivity](../android/app/src/main/java/com/winlin926/dshcarry/ui/LaunchRouterActivity.kt) → APK | Host selection, GeckoView lifecycle, platform capabilities, and updates |
| Self-hosted relay | [remote-server/src/main.ts](../remote-server/src/main.ts) | Separate Node.js service for identity, pairing relationships, browser sessions, and reverse tunnels |

The [build configuration](../tsdown.config.ts) produces three plugin bundles. The DSH module loader loads `client.js`. The gateway serves `boot.js`. A working desktop panel alone does not establish that the phone has loaded the latest boot script.

## 2. Host lifecycle

1. [cordis.patch.yml](../cordis.patch.yml) registers the plugin. `apply()` loads a profile-specific host identity and reuses the DSH WebServer, starting one on loopback if necessary.
2. [network.ts](../src/host/network.ts) selects authentication by capability. Legacy hosts expose `authenticatedUrl` and `authorizeIndex` for a host cookie. Modern hosts register an internal authentication provider and create an owner peer. Associated service lookup tries the property, the colon key such as `connection:authentication`, and then the legacy dotted key.
3. [HostController](../src/host/controller.ts) initializes preferences, devices, and remote access settings. After registering the management handlers, `restoreConnection()` restores saved state. New installations start with access disabled.
4. Launch plans cover LAN, fixed gateways, self-hosted relays, and quick tunnels. A transition queue serializes start and stop. The `generation` counter invalidates stale asynchronous results. [quick-public-coordinator.ts](../src/host/quick-public-coordinator.ts) handles fallback when replacing a tunnel.
5. Turning off access invalidates pairing tickets, closes the gateway and related transports, releases the keep-awake request, and saves the disabled state. Plugin disposal calls `stop({ persist: false })` so the next host launch can restore the previous preference.

**Listeners.** The DSH WebServer and the phone-facing gateway are separate. The gateway normally listens on `0.0.0.0` and enforces host, origin, and device checks. Point a reverse proxy at the Carry port shown in the panel. Keep the internal DSH port private.

## 3. Pairing and revocation

### LAN and public gateway pairing

The phone may poll before the desktop approves. The diagram shows one claim for clarity. Self-hosted relay pairing uses the separate ticket flow below.

```mermaid
sequenceDiagram
  participant P as Phone
  participant G as Gateway
  participant S as PairingService
  participant D as Desktop
  D->>S: issue()
  S-->>D: QR
  P->>G: GET /pair
  P->>G: POST /rc/pair/request
  G->>S: request()
  S-->>G: id + key
  G-->>P: id + key
  D->>S: approve / reject
  P->>G: POST /rc/pair/claim
  G->>S: claim()
  S-->>G: state
  alt approved
    G-->>P: Set-Cookie (dsh_rc)
    P->>G: GET /
    G-->>P: DSH HTML + /rc/boot.js
  else pending / rejected / expired
    G-->>P: No device cookie
  end
```

- [PairingService](../src/pairing.ts) issues a gateway code valid for five minutes. The [pairing page](../src/pages/pairing-script.ts) reads parameters from the URL fragment and submits them. Retrying with the same valid ticket and retry key recovers a pending request if the first response was lost.
- [Gateway routes](../src/gateway/routes.ts) check the host fingerprint for public pairing. Desktop approval rechecks the request ID, device name, and fingerprint. The phone claims the result with the request ID and claim key. No device cookie is issued before approval.
- [GatewayAuth](../src/gateway/auth.ts) recognizes a paired client by its `dsh_rc` cookie. Durable authorizations have a rolling 30-day idle period. Temporary public access keeps authorization in memory with a cookie lifetime of at most 24 hours. Closing that temporary entry requires pairing again.
- Revocation closes the device’s connections and invalidates its previews. Turning off access preserves durable records. A browser and the Android app use separate cookie stores and pair independently.

### Self-hosted relay pairing

[Discovery](../src/remote/node-api.ts) at `/.well-known/dsh-remote` distinguishes a single-host `gateway` from a multi-host `service`. The relay and registered computers have separate identities. Investigate a changed fingerprint before trusting a replacement.

[ServiceNodeCoordinator](../src/host/service-node-coordinator.ts) manages registration, tickets, and device mapping. The [relay pairing routes](../remote-server/src/http/routes/pairings.ts) handle single-use claims, device proof of possession, and confirmation. The phone confirms the target and the computer approves the relationship. Unacknowledged decisions can be resent on reconnect. The browser can select a paired computer through `/hosts`.

## 4. From phone to DSH

### One management route, two permission levels

Both panels use `POST /api/dsh-remote-connect/manage`. The entry point determines identity. A request body cannot declare the caller local.

| Entry point | Identity check | Examples |
| --- | --- | --- |
| Local HTTP or desktop IPC | [Host handlers](../src/index.ts) use trusted host access and reject remote markers. HTTP also checks loopback, same origin, and internal gateway credentials. | Start or stop access, approve pairing, configure domains, revoke other devices |
| Phone gateway | [Gateway](../src/gateway.ts) checks authorization and passes `local=false` with the device ID. | Read status, rename or unpair this device, set route preference, control computer sleep, browse and create workspace folders |

[manage.ts](../src/host/manage.ts) enforces `localOnly`, `requireCallerDevice`, and per-action validation, while [directory-browser.ts](../src/host/directory-browser.ts) validates paths for remote directory listing and creation. The [management contract](../src/shared/manage-contract.ts) defines shared messages. When adding actions, check both writable fields and the remote response. Hiding a button is insufficient. A paired phone still has powerful access to DSH tools and workspace files.

### Page and data flow

1. Discovery, pairing, downloads, and previews have dedicated admission rules. Remaining gateway requests go through device and origin checks. Direct and relay markers are accepted only on loopback and resolved to authorized devices.
2. For the home page, [injectBoot](../src/boot.ts) inserts a content-fingerprinted `/rc/boot.js?v=<hash>` before the DSH scripts and adds viewport and PWA metadata; the gateway gzip-compresses the HTML when accepted and emits a `Link: rel=preload` header for the versioned boot script. Requests matching the active fingerprint receive gzip-compressed `private, max-age=31536000, immutable` caching to avoid a blocking 304 round-trip on repeat loads; unversioned or mismatched requests fall back to `private, no-cache` with ETag revalidation.
3. The [proxy](../src/gateway/proxy.ts) authenticates HTTP and WebSocket traffic upstream using the internal session. It strips upstream `Set-Cookie` headers and rewrites loopback redirects. The phone does not need the desktop’s DSH login cookie.
4. The boot script installs `__DSH_TRANSPORT__` and exposes connection state via `__DSH_RC_CONNECTION__`. The React client binds the DSH connection to this runtime. Where service workers are available, the [asset cache](../src/pwa-paths.ts) enables Navigation Preload to overlap document fetches with worker startup and stores versioned or hashed frontend assets, multi-batch plugin combos (keyed per batch slot), and immutable `boot.js` builds while excluding API, management, and pairing routes; both the mobile browser control center and Android settings can clear these asset caches without removing device pairing.

## 5. Route selection and recovery

An **entry** is the address that loaded the page. A **route** carries subsequent traffic. A public entry can switch to WebRTC after pairing. A LAN client can use the HTTP or HTTPS gateway directly without WebRTC.

| Route | Components | Behavior |
| --- | --- | --- |
| LAN or forwarded public entry | Browser → optional tunnel or reverse proxy → Gateway | Uses the entry transport. LAN TLS disables WebRTC negotiation. |
| WebRTC | [boot-direct.ts](../src/boot-direct.ts) → [peer.ts](../src/direct/peer.ts) → [bridge.ts](../src/direct/bridge.ts) | A paired device negotiates through `/rc/direct/signal`. DataChannel requests return to the gateway over loopback for authorization. |
| Self-hosted relay | [Tunnel hub](../remote-server/src/tunnel/hub.ts) ↔ [ServiceNode](../src/service-node.ts) → [forwarding target](../src/service-node/forward-shared.ts) | Device-bearing frames map to the local gateway. A compatibility path without device metadata can use the internal upstream. |

- [Route memory](../src/boot/route-cache.ts) keeps up to eight entries for 24 hours, keyed by network hints and entry type. It grants no authorization. The [selector](../src/boot/line-selector.ts) weighs preference, consecutive failures, and relative latency. A slow response is distinct from an outage.
- The [transport](../src/boot/direct-transport.ts) reconnects sockets when routes change. Only uncancelled `GET` and `HEAD` requests may fall back to another route on failure. A write may have reached the host even when its response was lost. Do not replay it automatically.
- The [runtime](../src/remote-runtime.ts) tracks `starting`, `connected`, `reconnecting`, and `blocked`. Readiness requires a connected host, a valid connection generation, and an open multiplexed socket once one has been observed. Unpairing stops ordinary retries. Check that the composer actually accepts input separately.
- [Recovery](../src/boot/recovery.ts) coordinates retries with [route probes](../src/boot/route-probe.ts). Results from a previous network must not overwrite new state. [DeferredSocket](../src/boot/deferred-socket.ts) delays auxiliary sockets so the primary session can recover first.

### Relay transport

The computer connects to `/v1/tunnel`. The path name is independent of the handshake’s `tunnelProtocol`, currently 2. Discovery, the tunnel, the [direct channel](../src/direct/protocol.ts), and the Android bridge have separate versions.

The [shared tunnel protocol](../src/remote/tunnel-protocol.ts) encodes a four-byte big-endian header length, a UTF-8 JSON header, and up to 48 KiB of payload per frame. HTTP, SSE, and WebSocket traffic share this tunnel. High and low watermarks pause and resume reads. Tunnel peers ping every 20 seconds and declare a peer lost after 60 seconds without frames. Individual streams have a separate 120-second idle budget.

The relay terminates TLS and can inspect forwarded content. Fingerprints identify peers and do not provide end-to-end encryption. See the [node protocol (Chinese)](public-node.md) and [deployment, backup, and upgrade guide](self-host.en.md).

## 6. Android, notifications, and files

- **Launch.** [HostStore](../android/app/src/main/java/com/winlin926/dshcarry/data/HostStore.kt) stores host metadata and recency without cookies in host JSON. The router skips explicitly revoked entries and keeps saved computers. [Alternate route checks](../android/app/src/main/java/com/winlin926/dshcarry/net/RouteAccess.kt) use the stored fingerprint and authenticated `/rc/ping` responses. Public cookies never transfer to HTTP. [SessionWebViewActivity](../android/app/src/main/java/com/winlin926/dshcarry/ui/SessionWebViewActivity.kt) manages loading, progress, the file picker, and Back.
- **Native bridge.** [native-bridge.ts](../src/shared/native-bridge.ts) checks the v1 interface and optional capabilities. The [bundled extension](../android/app/src/main/assets/extensions/dsh-carry-bridge/) carries messages. [GeckoSessionEngine](../android/app/src/main/java/com/winlin926/dshcarry/engine/GeckoSessionEngine.kt) checks sender origin. Android exposes per-computer route preferences through the optional `getRoutePreference()` method. The panel opens the same route picker as Android settings. Older clients and browsers keep the web controls.
- **Touch.** [mobile-gestures.ts](../src/boot/mobile-gestures.ts) coordinates drawers, selection, and Back. [mobile-composer.ts](../src/boot/mobile-composer.ts) fits message actions to the available width on touch browsers, PWAs and the app. Only the app adds an attachment sheet. Browsers retain native selection and file picking. When DSH markup changes, verify that input and the original DSH controls still work.
- **Notifications.** The [session observer](../src/push/session-observer.ts) tracks pending attention. Browsers can use Web Push or foreground alerts. The [Android notification service](../android/app/src/main/java/com/winlin926/dshcarry/notify/NotificationMonitorService.kt) sends `pushHeartbeat` with origin-scoped credentials. It can wait for a foreground session if the runtime is unavailable. An ordinary HTTP 403 triggers a retry with backoff. A 403 with `X-DSH-Access: revoked` stops polling for that address.
- **Files.** [File links](../src/boot/file-links.ts) use `/rc/workspace-file`. The [preview service](../src/workspace-preview.ts) checks absolute paths, protected locations, open file identity, and a 48 MiB file limit. Sandboxed HTML can run scripts and load public HTTPS resources. XML, SVG and other documents have their own sandbox. Temporary URLs grant access to the entry file, detected resources and extra files approved for this preview in the original chat via `/rc/preview-access`. Protected paths stay blocked. Sites expire after two idle hours or twelve hours total, with at most 32 sites retained. Android [previews](../android/app/src/main/java/com/winlin926/dshcarry/ui/PreviewActivity.kt) use a separate session without the main native bridge.

## 7. Persistent state and delivery

| Location | State | Operational notes |
| --- | --- | --- |
| `DSH_HOME/dsh-remote-connect/<profile>/` | `host-identity.json`, `preferences.json`, `devices.json`, `public-nodes.json`, `service-nodes.json` | The default root is `~/.dsh`. Check the active profile before treating missing devices as data loss. |
| Same profile | `vapid.json`, `push-subscriptions.json`, `boot-reports.jsonl` | Boot reports are size-limited. Review paths and addresses before sharing. Never commit credentials, QR codes, or preview links. |
| Relay `DATA_DIR` | `remote-server.sqlite`, `node-identity.json`, `pairing-key.json` | Preserve the database, identity, and pairing key together using the deployment guide. |
| Phone | Browser or GeckoView site data, stored hosts, and route memory | Clearing site data can require pairing again. Resetting a route preference does not revoke authorization. |

The [release workflow](../.github/workflows/publish.yml) creates a GitHub Release on a version tag push. With signing configured, the Android job builds and verifies the APK and generates the checksum and [update manifest](../scripts/make-android-update-manifest.mjs). Publishing to npm uses a separate manual switch. Avoid pushing tags for packaging tests.

The [desktop APK service](../src/host/android-apk.ts) checks the source, size, and digest. Only local or authorized direct LAN callers can prepare a LAN download. Its 30-minute token cannot pair a device. The [Android installer](../android/app/src/main/java/com/winlin926/dshcarry/update/ApkUpdateInstaller.kt) also checks the package and compares the archive signer with the installed app and manifest.

## 8. Changes and verification

| Symptom or change | Inspect first | Regression coverage |
| --- | --- | --- |
| Desktop works, phone cannot open | Authorization, origin checks, HTML, boot script | [Host](../tests/host.test.ts), [gateway](../tests/gateway.test.ts), [permissions](../tests/manage-permissions.test.ts) |
| Stalled session or duplicate writes after switching networks | Probe generation, route selection, primary socket, write path | [Selector](../tests/line-selector.test.ts), [probes](../tests/route-probe.test.ts), [direct](../tests/boot-direct.test.ts) |
| Only relay access fails | Node fingerprint, device relationship, tunnel handshake and heartbeats | [End-to-end](../tests/relay-e2e.test.ts), [relay tests](../remote-server/test/) |
| Android Back, attachments, or alerts | Bridge capabilities, origin checks, extension, native state | [Bridge](../tests/native-bridge-content.test.ts), [gestures](../tests/mobile-gestures.test.ts), [device checks (Chinese)](android-regression.md) |
| Preview fails or survives revocation | Open file handle, temporary URL, device cleanup | [Preview security](../tests/workspace-preview-security.test.ts), [gateway](../tests/gateway.test.ts) |

Use the Node.js and pnpm versions in [package.json](../package.json). [Vitest setup](../tests/setup-boot.ts) builds the current boot script in memory. Tests leave `lib/boot.js` untouched. Production builds replace the loaded bundles. If a running DSH instance links to this checkout, build in an isolated copy that includes your current changes.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm qa:mobile
```

For shared protocol changes, also run `pnpm --filter dsh-remote-server run typecheck` and `pnpm --filter dsh-remote-server test`. For Android, use JDK 21 in `android/` and run `.\gradlew.bat testDebugUnitTest lintDebug assembleDebug`. Browser checks do not cover Android Back, file permissions, screen locking, or network handoffs. See also the [host interface map (Chinese)](features.md).

### Build and verification boundaries

- `pnpm typecheck` covers the plugin, tests, Android content script and pairing page. The service worker uses separate WebWorker types. Relay tests resolve `#dist/` to source for type checking and to the fresh build at runtime.
- The [Android extension](../android/bridge/content.ts), gestures and composer share [host selectors](../src/shared/host-dom.ts). `pnpm qa:mobile` checks selector syntax and verifies the conversation, composer, attachments and sidebar in a running host. Gradle uses Node.js 24.9+ to generate `content.js` under the build directory. Increment the extension manifest version when the built-in extension changes. Unknown layouts must preserve host controls and cannot prove a safe reload or chat home.
- Pin the full stable GeckoView artifact version. On upgrades, recheck extension loading, cookies, attachments, Back and network changes. Release uses R8. Retain the matching `mapping.txt` for each signed APK. Remove the standalone R8 override when moving to AGP 8.13.2 or later.
- [React lifecycle tests](../tests/panel-lifecycle.test.ts) exercise polling and cleanup. [Route tests](../tests/direct-e2e.test.ts) run a real gateway and WebRTC with simulated network events and browser cookie storage. Android tests cover fingerprint, authorization and mirror order. See the [phone checks](android-regression.md) for hardware validation.
