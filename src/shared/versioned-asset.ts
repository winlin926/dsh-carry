export default function versionedAsset(url: URL, rev: RegExp, boot?: RegExp): boolean {
  let path = url.pathname
  for (let i = 0; i < 3; i++) {
    try {
      const decoded = decodeURIComponent(path)
      if (decoded === path) break
      path = decoded
    } catch {
      return false
    }
  }
  if (/[\\%\x00-\x1f]/.test(path) || path.startsWith('//') || path.split('/').some((p) => p === '.' || p === '..'))
    return false
  if (path === '/rc/boot.js') return url.pathname === path && !!boot?.test(url.searchParams.get('v') ?? '')
  if (/^\/(?:api|rc|v1|pair|\.well-known)(?:\/|$)/i.test(path)) return false
  const HASHED_ASSET_PATH = /^\/assets\/.+[-.][A-Za-z0-9_-]{6,}\.(?:js|mjs|css|woff2?|svg|png|webp)$/i
  const PACKAGE_HASHED_ASSET_PATH =
    /^\/plugins\/(?:@[^/]+\/[^/]+|[^@/][^/]*)\/assets\/.+-[A-Fa-f0-9]{12}\.(?:js|mjs|css|woff2?|svg|png|webp|ico|jpg|jpeg|gif)$/i
  if (HASHED_ASSET_PATH.test(path) || PACKAGE_HASHED_ASSET_PATH.test(path)) return true
  if (!rev.test(url.searchParams.get('rev') ?? '')) return false
  if (path === '/plugins/' && url.search.startsWith('??')) return true
  return /\.(?:js|mjs|css|woff2?|svg|png|webp|ico|jpe?g|gif)$/i.test(path)
}
