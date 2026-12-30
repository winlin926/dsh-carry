// Keep one HttpOnly cookie per entry in Gecko. HTTP, WebSockets and native requests
// send only that entry's credential, using the wire name understood by older hosts.
// biome-ignore lint/correctness/noUnusedVariables: shared with the next classic background script.
const deviceCookies = (() => {
  const urls = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }

  function name(url) {
    const { protocol, port } = new URL(url)
    return protocol === 'https:' || protocol === 'wss:' ? `dsh_rc_https_${port || 443}` : `dsh_rc_http_${port || 80}`
  }

  function select(url, header) {
    if (!header.includes('dsh_rc_')) return header
    const prefix = `${name(url)}=`
    const pairs = header.split(/;\s*/)
    const active = pairs.find((pair) => pair.startsWith(prefix))
    const other = pairs.filter((pair) => !pair.startsWith('dsh_rc_') && !(active && pair.startsWith('dsh_rc=')))
    if (active) other.push(`dsh_rc=${active.slice(prefix.length)}`)
    return other.join('; ')
  }

  browser.webRequest.onBeforeSendHeaders.addListener(
    ({ url, requestHeaders }) => {
      const cookie = requestHeaders.find((item) => item.name.toLowerCase() === 'cookie')
      if (!cookie?.value) return
      const value = select(url, cookie.value)
      if (value === cookie.value) return
      cookie.value = value
      return { requestHeaders: value ? requestHeaders : requestHeaders.filter((item) => item !== cookie) }
    },
    urls,
    ['blocking', 'requestHeaders'],
  )

  // An older gateway still sets the shared name on claim, renewal and sign-out.
  browser.webRequest.onHeadersReceived.addListener(
    ({ url, responseHeaders }) => {
      let changed = false
      for (const item of responseHeaders) {
        if (item.name.toLowerCase() !== 'set-cookie' || !item.value?.startsWith('dsh_rc=')) continue
        item.value = name(url) + item.value.slice('dsh_rc'.length)
        changed = true
      }
      if (changed) return { responseHeaders }
    },
    urls,
    ['blocking', 'responseHeaders'],
  )

  return { name, select }
})()
