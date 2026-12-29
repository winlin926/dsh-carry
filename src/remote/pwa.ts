/** The gateway, relay and package check share the same public icon routes. */
export const PWA_MANIFEST_PATH = '/rc/manifest.webmanifest'
const logo = '/rc/icon-512.png'
const touch = '/apple-touch-icon.png'
const badge = '/rc/notification-badge.png'
export const PWA_ICONS = new Map([
  [logo, 'logo.png'],
  [touch, 'apple-touch-icon.png'],
  [badge, 'notification-badge.png'],
])

// Version the artwork independently of plugin releases so unchanged icons stay cached.
const revision = '?v=2'
export const APPLE_TOUCH_ICON_URL = touch + revision
export const PWA_ICON_URL = logo + revision
export const NOTIFICATION_ICONS = { icon: PWA_ICON_URL, badge: badge + revision }
