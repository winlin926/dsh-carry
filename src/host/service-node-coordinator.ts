import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { HostIdentity } from '../host-identity.js'
import type { PairingService } from '../pairing.js'
import type { PublicNodeRecord } from '../public-node-config.js'
import { SERVICE_NODE_REVOCATIONS_FILE, updatePendingRevocations } from '../service-node/credentials.js'
import {
  ServiceNode,
  forgetServiceNode,
  unregisterServiceNode,
  type ServiceNodeStatus,
  type ServicePairing,
} from '../service-node.js'
import { serviceNodeStatus } from './status.js'
import type { LaunchPlan } from './types.js'

export interface ServiceNodeCoordinatorDeps {
  storage: string
  hostIdentity: HostIdentity
  nodeVersion: string
  upstreamOrigin: URL
  upstreamCookie: () => string
  pairing: PairingService
  hostAlias: () => string
  resolveProxy: () => Promise<string | undefined>
  isDisposed: () => boolean
  currentPlan: () => LaunchPlan | undefined
  planNode: (plan: LaunchPlan | undefined) => PublicNodeRecord | undefined
  onRequestsChanged?: () => void
  revokeGatewayDevice: (deviceId: string) => void
  log: (event: string, fields: Record<string, unknown>) => void
}

/**
 * Coordinates the Host's outbound reverse-tunnel to a self-hosted service node, including
 * single-flight QR ticket caching, relay device admission, outbound proxy propagation,
 * host-side revocation sync (`pair.revoked`), and node removal/unregistration.
 */
export class ServiceNodeCoordinator {
  private serviceNode: ServiceNode | undefined
  private relayMark = ''
  private relayScope?: string
  private readonly relayDevices = new Set<string>()
  private readonly relayClientIds = new Map<string, string>()
  private readonly knownRelayOrigins = new Set<string>()
  private serviceQr: { url: string; expiresAt: number } | undefined
  private serviceQrInflight: Promise<void> | undefined
  private unregisterNotice: { origin: string; message: string } | undefined

  constructor(private readonly deps: ServiceNodeCoordinatorDeps) {}

  get ticket(): { url: string; expiresAt: number } | undefined {
    return this.serviceQr
  }

  get isConnected(): boolean {
    return this.serviceNode?.status().connected === true
  }

  get pendingPairings(): ServicePairing[] {
    return this.serviceNode?.status().pendingPairings ?? []
  }

  resetQr(): void {
    this.serviceQr = undefined
  }

  clearUnregisterNoticeIfOrigin(origin: string): void {
    if (this.unregisterNotice?.origin === origin) this.unregisterNotice = undefined
  }

  resolveRelayDevice(mark: string): string | undefined {
    return this.relayMark && mark.startsWith(this.relayMark) ? mark.slice(this.relayMark.length) : undefined
  }

  clearRelay(): void {
    this.relayMark = ''
    this.relayScope = undefined
    for (const id of this.relayDevices) this.deps.revokeGatewayDevice(id)
    this.relayDevices.clear()
    this.relayClientIds.clear()
  }

  /** Notify the active service node when a relay-paired device is revoked on the Host. */
  notifyDeviceRevoked(relayDeviceId: string, knownClientId?: string): void {
    const owner = this.deps.pairing.relayOwnerOf(relayDeviceId)
    const clientId = knownClientId ?? this.relayClientIds.get(relayDeviceId) ?? owner?.clientId
    this.relayDevices.delete(relayDeviceId)
    this.relayClientIds.delete(relayDeviceId)
    if (!clientId) return
    if (this.relayScope && this.deps.pairing.relayId(this.relayScope, clientId) === relayDeviceId)
      this.serviceNode?.notifyDeviceRevoked(clientId)
    if (owner?.origin) {
      this.knownRelayOrigins.add(owner.origin)
      this.persistRelayRevocation(owner.origin, clientId)
    }
  }

  /** Notify the active service node that all devices for this Host were revoked (wildcard '*'). */
  notifyAllRevoked(): void {
    this.relayDevices.clear()
    this.relayClientIds.clear()
    const activeOrigin = this.serviceNode?.status().origin
    this.serviceNode?.notifyDeviceRevoked('*')
    for (const origin of this.knownRelayOrigins) {
      if (origin !== activeOrigin) this.persistRelayRevocation(origin, '*')
    }
    this.knownRelayOrigins.clear()
  }

  /** Queue a revocation in the owning relay's durable file; its ServiceNode replays it on activation and clears it on ack. */
  private persistRelayRevocation(origin: string, clientDeviceId: string): void {
    const file = join(this.deps.storage, SERVICE_NODE_REVOCATIONS_FILE)
    void updatePendingRevocations(file, origin, this.deps.hostIdentity.hostId, (devices) => {
      if (devices.has(clientDeviceId)) return false
      devices.add(clientDeviceId)
      return true
    }).catch(() => undefined)
  }

  /** Reconnect the active service node so updated outbound proxy settings take effect immediately. */
  reconnect(): void {
    this.serviceNode?.reconnect()
  }

  async ensureServiceQr(): Promise<void> {
    // A ticket stays valid until its expiry; connect and switch paths only ask for a new one when the
    // panel has nothing usable to show.
    if (this.serviceQr && this.serviceQr.expiresAt > Date.now()) return
    await this.issueServiceQr()
  }

  issueServiceQr(): Promise<void> {
    if (this.serviceQrInflight) return this.serviceQrInflight
    const node = this.serviceNode
    if (!node) return Promise.resolve()
    this.serviceQrInflight = (async () => {
      try {
        const ticket = await node.issueTicket()
        // The node may have been stopped or swapped while the ticket request was in flight.
        if (this.serviceNode === node) this.serviceQr = ticket
      } catch {
        /* The tunnel status carries the failure back to the panel. */
      } finally {
        if (this.serviceNode === node) this.serviceQrInflight = undefined
      }
    })()
    return this.serviceQrInflight
  }

  async reconcile(): Promise<void> {
    const currentPlan = this.deps.currentPlan()
    const plan = currentPlan?.kind === 'service' ? currentPlan : undefined
    const record = this.deps.planNode(plan)
    // A node whose identity changed is used for nothing until the user confirms it: the tunnel must
    // not register this Host with a node that may be someone else now.
    const wanted = record?.identityChange === null ? record.url : undefined
    if (this.serviceNode && this.serviceNode.status().origin !== wanted) {
      const previous = this.serviceNode
      this.serviceNode = undefined
      this.serviceQr = undefined
      this.serviceQrInflight = undefined
      this.clearRelay()
      await previous.stop()
    }
    if (!plan || !record || !wanted || this.serviceNode || this.deps.isDisposed() || this.deps.currentPlan() !== plan)
      return

    const scope = record.node?.id ?? record.fingerprint ?? wanted
    this.relayScope = scope
    this.relayMark = `${randomUUID()}:`
    const mark = this.relayMark
    const node = new ServiceNode({
      origin: wanted,
      hostId: this.deps.hostIdentity.hostId,
      identityKey: this.deps.hostIdentity.publicKey,
      privateKey: this.deps.hostIdentity.privateKey,
      clientVersion: this.deps.nodeVersion,
      hostName: this.deps.hostAlias(),
      resolveProxy: this.deps.resolveProxy,
      upstreamOrigin: this.deps.upstreamOrigin,
      upstreamCookie: this.deps.upstreamCookie,
      storage: this.deps.storage,
      log: this.deps.log,
      relayTarget: (device) => {
        if (
          this.relayMark !== mark ||
          this.deps.currentPlan() !== plan ||
          this.deps.planNode(plan)?.identityChange !== null
        )
          return undefined
        const id = this.deps.pairing.admitRelay(scope, device, wanted)
        if (!id) return undefined
        this.relayDevices.add(id)
        this.relayClientIds.set(id, device.id)
        return { port: plan.port, mark: mark + id }
      },
      relayPairComplete: (clientId) => {
        if (this.relayMark === mark) this.deps.pairing.confirmRelay(scope, clientId)
      },
      relayPairRevoked: (clientId) => {
        if (this.relayMark === mark) this.deps.pairing.revokeRelay(scope, clientId)
      },
      onRequestsChanged: this.deps.onRequestsChanged,
      onConnected: () => {
        this.unregisterNotice = undefined
        void this.ensureServiceQr()
      },
    })
    this.serviceNode = node
    for (const clientId of this.deps.pairing.expiredClients(scope)) node.notifyDeviceRevoked(clientId)
    // Start in non-blocking mode so launch() never stalls stop() or LAN switching on a slow relay connect.
    const startAndQr = Promise.resolve()
      .then(() => node.start({ wait: false }))
      .then(async () => {
        if (this.serviceNode === node && node.status().connected) await this.ensureServiceQr()
      })
      .catch((failure) => {
        if (this.serviceNode === node) {
          this.deps.log('service-node-error', {
            origin: wanted,
            message: failure instanceof Error ? failure.message : '自建服务器启动失败。',
          })
        }
      })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        startAndQr,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 50)
          timer.unref?.()
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  approvePairing(id: string): void {
    if (!this.serviceNode) throw new Error('当前没有连接自建服务器。')
    if (!id) throw new Error('缺少要处理的配对请求。')
    this.serviceNode.approvePairing(id)
  }

  rejectPairing(id: string): void {
    if (!this.serviceNode) throw new Error('当前没有连接自建服务器。')
    if (!id) throw new Error('缺少要处理的配对请求。')
    this.serviceNode.rejectPairing(id)
  }

  async removeServiceNode(origin: string, wasActive: boolean, stopHost: () => Promise<void>): Promise<void> {
    this.unregisterNotice = undefined
    this.knownRelayOrigins.delete(origin)
    this.deps.pairing.forgetRelayOrigin(origin)
    const live = this.serviceNode?.status().origin === origin ? this.serviceNode : undefined
    if (live) {
      this.serviceNode = undefined
      this.serviceQr = undefined
      this.serviceQrInflight = undefined
      this.clearRelay()
      await live.stop()
    }
    // Local removal must finish even if LAN certificate preflight fails.
    let fallbackError: unknown
    if (wasActive) {
      try {
        await stopHost()
      } catch (error) {
        fallbackError = error
      }
    }
    try {
      if (live) await live.unregister()
      else
        await unregisterServiceNode(
          this.deps.storage,
          origin,
          { hostId: this.deps.hostIdentity.hostId },
          this.deps.resolveProxy,
        )
      this.deps.log('service-node-unregister', { origin, hostId: this.deps.hostIdentity.hostId })
    } catch (failure) {
      const reason = failure instanceof Error && failure.message ? failure.message : '撤销节点注册失败。'
      this.unregisterNotice = {
        origin,
        message: `节点上的主机注册可能仍在（${reason}）重新添加前需要在该节点上重置。`,
      }
      this.deps.log('service-node-unregister-failed', {
        origin,
        hostId: this.deps.hostIdentity.hostId,
        message: reason,
      })
    }
    // The local record is gone either way; the notice above explains a failed node cleanup.
    if (live) await live.forget(origin)
    else await forgetServiceNode(this.deps.storage, origin)
    if (fallbackError) throw fallbackError
  }

  async forgetOrigin(origin: string): Promise<void> {
    this.knownRelayOrigins.delete(origin)
    this.deps.pairing.forgetRelayOrigin(origin)
    if (this.serviceNode) await this.serviceNode.forget(origin)
    else await forgetServiceNode(this.deps.storage, origin)
  }

  tunnelStatus(identityBlocked: boolean, isServicePlan: boolean): ServiceNodeStatus | undefined {
    return !identityBlocked && isServicePlan ? this.serviceNode?.status() : undefined
  }

  panelStatus(
    record: PublicNodeRecord | undefined,
    activeNode: PublicNodeRecord | undefined,
    tunnel: ServiceNodeStatus | undefined,
  ) {
    return serviceNodeStatus(activeNode?.kind === 'service' ? activeNode : record, tunnel, this.unregisterNotice)
  }
}
