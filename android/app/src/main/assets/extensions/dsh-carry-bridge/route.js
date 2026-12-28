// The transport tab gets no app controls. Its rendezvous ID stays in the isolated world.
;(() => {
  const connect = (event) => {
    if (event.source !== window || event.origin !== location.origin || event.data !== 'dsh-carry-route') return
    const page = event.ports[0]
    const fingerprint = document.documentElement.dataset.dshComputer
    if (!page || !fingerprint) return
    window.removeEventListener('message', connect)
    const native = browser.runtime.connectNative('dshCarryRoute')
    native.onMessage.addListener(({ key }) => {
      const route = browser.runtime.connect({ name: 'endpoint:' + key })
      route.onMessage.addListener((message) => {
        if (message === 'registered') native.postMessage({ fingerprint })
        else page.postMessage(message)
      })
      page.onmessage = ({ data }) => route.postMessage(data)
      route.onDisconnect.addListener(() => native.disconnect())
      native.onDisconnect.addListener(() => route.disconnect())
    })
  }
  window.addEventListener('message', connect)
})()
