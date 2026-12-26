export const HASHED_ASSET_PATH = /^\/assets\/.+[-.][A-Za-z0-9_-]{6,}\.(?:js|mjs|css|woff2?|svg|png|webp)$/i
export const PACKAGE_HASHED_ASSET_PATH =
  /^\/plugins\/(?:@[^/]+\/[^/]+|[^@/][^/]*)\/assets\/.+-[A-Fa-f0-9]{12}\.(?:js|mjs|css|woff2?|svg|png|webp|ico|jpg|jpeg|gif)$/i
export const ASSET_REV = /^[\w-]{1,64}$/
export const BOOT_VERSION_PATTERN = /^[A-Za-z0-9_-]{12,64}$/
