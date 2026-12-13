import { networkInterfaces } from 'node:os'
import { openQuickPublic } from './tunnel/quick-public.js'

/** Every non-internal IPv4 this computer has, so the phone can be handed a URL it can actually reach. */
export function lanAddresses(interfaces = networkInterfaces()): string[] {
  const found: string[] = []
  for (const list of Object.values(interfaces)) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) found.push(info.address)
    }
  }
  return found
}

export type TunnelChoice = 'auto' | 'tailscale' | 'cloudflare' | 'off'

export interface PublicTunnel {
  url: string
  provider: 'tailscale' | 'cloudflared'
  stop: () => Promise<void>
}

export interface PublicTunnelOptions {
  port: number
  choice: TunnelChoice
  log: (message: string) => void
}

/** One-click public access through whichever tunnel this computer already has; never a hard failure. */
export async function openPublic(options: PublicTunnelOptions): Promise<PublicTunnel | undefined> {
  if (options.choice === 'off') return undefined
  const preferredProvider =
    options.choice === 'tailscale'
      ? ('tailscale' as const)
      : options.choice === 'cloudflare'
        ? ('cloudflared' as const)
        : undefined
  try {
    const opening = await openQuickPublic({
      port: options.port,
      log: options.log,
      ...(preferredProvider ? { preferredProvider } : {}),
    })
    if (opening.reason) options.log('公网连接降级：' + opening.reason)
    return { url: opening.tunnel.url, provider: opening.provider, stop: opening.tunnel.stop }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    options.log('公网通道未开启：' + reason)
    return undefined
  }
}
