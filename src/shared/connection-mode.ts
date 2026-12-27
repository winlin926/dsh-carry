/** Origin storage is already browser-local. Include the computer for relays serving multiple hosts. */
export type ConnectionMode = 'auto' | 'lan-only' | 'public-only'

export function browserMode(fingerprint?: string): ConnectionMode {
  try {
    const mode = localStorage.getItem(`dsh-rc-mode:${fingerprint ?? ''}`)
    if (mode === 'lan-only' || mode === 'public-only') return mode
  } catch {}
  return 'auto'
}

export function saveBrowserMode(fingerprint: string, mode: ConnectionMode): boolean {
  try {
    localStorage.setItem(`dsh-rc-mode:${fingerprint}`, mode)
  } catch {
    return false
  }
  window.dispatchEvent(new Event('dsh-rc-route-preference'))
  return true
}
