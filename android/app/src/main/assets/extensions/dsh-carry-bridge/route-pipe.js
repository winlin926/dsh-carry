;(() => {
  // The two isolated content scripts receive a one-use key from the same Android session.
  // Forward structured clones here so no binary traffic goes through native JSON messaging.
  const endpoints = new Map()
  browser.runtime.onConnect.addListener((port) => {
    const [role, key] = port.name.split(':')
    if (!key) return
    if (role === 'endpoint') {
      endpoints.set(key, port)
      port.onDisconnect.addListener(() => endpoints.delete(key))
      port.postMessage('registered')
      return
    }
    const peer = endpoints.get(key)
    if (role !== 'workspace' || !peer) return port.disconnect()
    endpoints.delete(key)
    port.onMessage.addListener((data) => peer.postMessage(data))
    peer.onMessage.addListener((data) => port.postMessage(data))
    port.onDisconnect.addListener(() => peer.disconnect())
    peer.onDisconnect.addListener(() => port.disconnect())
  })
})()
