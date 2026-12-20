import { BlockList, isIP } from 'node:net'

/** IANA special-purpose ranges that are not ordinary public destinations. */
const NON_PUBLIC = new BlockList()
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // RFC 6598 carrier-grade NAT, also used by Tailscale
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15], // RFC 2544 benchmarking, commonly a TUN proxy range
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes broadcast
] as const)
  NON_PUBLIC.addSubnet(network, prefix, 'ipv4')
for (const [network, prefix] of [
  ['::', 96], // unspecified, loopback and deprecated IPv4-compatible
  ['64:ff9b::', 96], // NAT64 well-known prefix
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard-only
  ['2001:2::', 48], // benchmarking
  ['2001:10::', 28], // ORCHID
  ['2001:20::', 28], // ORCHIDv2
  ['2001:db8::', 32], // documentation
  ['3fff::', 20], // documentation
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link local
  ['fec0::', 10], // deprecated site local
  ['ff00::', 8], // multicast
] as const)
  NON_PUBLIC.addSubnet(network, prefix, 'ipv6')

function mappedIPv4(host: string): string | undefined {
  const match = /^::ffff:(?:([0-9]{1,3}(?:\.[0-9]{1,3}){3})|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(host)
  if (!match) return undefined
  if (match[1]) return match[1]
  const high = Number.parseInt(match[2]!, 16),
    low = Number.parseInt(match[3]!, 16)
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
}

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/\.+$/, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  const family = isIP(host)
  if (family === 4) return NON_PUBLIC.check(host, 'ipv4')
  if (family === 6) {
    if (host.includes('%')) return true
    // IPv4-mapped addresses are classified by the embedded IPv4 address.
    if (host.startsWith('::ffff:')) {
      const mapped = mappedIPv4(host)
      return !mapped || NON_PUBLIC.check(mapped, 'ipv4')
    }
    return NON_PUBLIC.check(host, 'ipv6')
  }
  return false
}

/** Only an HTTPS origin can be used; no paths, credentials or private destinations. */
export function normalizePublicUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('自定义域名格式无效。')
  }
  if (parsed.protocol !== 'https:') throw new Error('自定义域名必须使用 https。')
  if (parsed.username || parsed.password) throw new Error('自定义域名不能包含用户信息。')
  if (parsed.search || parsed.hash) throw new Error('自定义域名不能包含查询参数或锚点。')
  if (parsed.pathname !== '/') throw new Error('自定义域名不能包含路径。')
  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '')
  if (!hostname.includes('.')) throw new Error('自定义域名必须包含域名后缀。')
  if (isPrivateHostname(hostname)) throw new Error('自定义域名不能是本机、内网或链路本地地址。')
  return parsed.origin
}
