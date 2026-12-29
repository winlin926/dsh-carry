import { PWA_ICONS, PWA_MANIFEST_PATH } from '../../../src/remote/pwa.js'

/**
 * Paths that belong to the relay node itself. Everything else — including `/`,
 * which serves the official DSH UI — is proxied to the Host for paired devices.
 */
const NODE_OWNED_EXACT = new Set([
  '/healthz',
  '/favicon.ico',
  PWA_MANIFEST_PATH,
  ...PWA_ICONS.keys(),
  '/v1',
  '/.well-known',
  '/pair',
  '/hosts',
])

const NODE_OWNED_PREFIXES = ['/v1/', '/.well-known/', '/pair/', '/hosts/']

/** True when the relay node handles this pathname without the Host tunnel. */
export function isNodeOwnedPath(pathname: string): boolean {
  if (NODE_OWNED_EXACT.has(pathname)) return true
  return NODE_OWNED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}
