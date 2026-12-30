export default function appUpgrade(releases: string) {
  type Bridge = import('../shared/native-bridge.js').DshCarryNativeBridge
  const app = window as Window & { dshCarryNative?: Bridge }
  function ready() {
    const bridge = app.dshCarryNative
    const openHostList = bridge?.openHostList
    if (openHostList) {
      const hosts = document.getElementById('hosts')!
      hosts.hidden = false
      hosts.onclick = () => openHostList()
    }
    bridge?.reportBootState?.('{"stage":"ready"}')
  }
  document.getElementById('update')!.onclick = () => {
    try {
      if (app.dshCarryNative?.openAppUpdate?.()) return
    } catch {
      // A disconnected native bridge can still leave the release page reachable.
    }
    window.open(releases, '_blank', 'noopener')
  }
  if (app.dshCarryNative) ready()
  else window.addEventListener('dsh-rc-native-ready', ready, { once: true })
}
