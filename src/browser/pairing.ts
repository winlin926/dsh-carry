export default async function runPairing(
  words: typeof import('../pages/pairing-script.js').pairingCopy,
  language: 'zh' | 'en',
  fingerprint: string | null,
  nodePublicKey: string | null,
) {
  const byId = (id: string) => document.getElementById(id)!
  const state = byId('state'),
    enter = byId('enter'),
    confirm = document.getElementById('confirm') as HTMLButtonElement | null,
    detail = byId('detail'),
    identity = document.getElementById('identity') as HTMLDetailsElement | null,
    languageButton = byId('language')
  const params = new URLSearchParams(location.hash.slice(1))
  let token = params.get('pair')
  const pinned = params.get('key') || nodePublicKey

  type CopyKey = keyof typeof words.zh
  const hints: Partial<Record<CopyKey, CopyKey>> = {
    pending: 'authority',
    network: 'stay',
    busy: 'later',
    qrInvalid: 'rescan',
    expired: 'rescan',
    rejected: 'ask',
    unknown: 'checkRequests',
    mismatch: 'rescan',
    verifyHttps: 'setup',
    verifyUnavailable: 'browser',
  }
  let status: CopyKey = 'checking'
  const canRetry = () => status === 'network' || status === 'busy'
  type Claim = { id: string; key: string }
  let claim: Claim | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    retryKey = '',
    started = false,
    running = false,
    finished = false
  const inFlight = new Set<AbortController>()
  const CLAIM_STORAGE_KEY = 'dsh-rc-pending-claim'
  function clearStoredClaim() {
    try {
      sessionStorage.removeItem(CLAIM_STORAGE_KEY)
    } catch {
      /* Storage may be unavailable. */
    }
  }
  function readStoredClaim() {
    try {
      const raw = sessionStorage.getItem(CLAIM_STORAGE_KEY)
      if (!raw) return undefined
      const data = JSON.parse(raw)
      if (
        data &&
        typeof data.id === 'string' &&
        data.id &&
        typeof data.key === 'string' &&
        data.key &&
        typeof data.expiresAt === 'number' &&
        Number.isFinite(data.expiresAt) &&
        data.expiresAt > Date.now()
      )
        return { id: data.id, key: data.key }
      clearStoredClaim()
    } catch {
      clearStoredClaim()
    }
    return undefined
  }
  function storeClaim(next: Claim & { expiresAt: number }) {
    try {
      sessionStorage.setItem(CLAIM_STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* Storage may be unavailable. */
    }
  }
  if (token) clearStoredClaim()
  else {
    const saved = readStoredClaim()
    if (saved) claim = saved
  }
  function render() {
    const copy = words[language]
    const compare = status === 'compare'
    const pending = status === 'pending'
    state.textContent = copy[status]
    state.className =
      status === 'checking' || status === 'sending' || pending
        ? 'working'
        : compare
          ? 'compare'
          : status === 'approved'
            ? 'connected'
            : ''
    const hint = hints[status]
    detail.textContent = hint ? copy[hint] : ''
    enter.hidden = !canRetry()
    if (confirm && identity) {
      confirm.hidden = !compare
      identity.hidden = !compare && !pending
      if (compare) identity.open = true
    }
  }
  function setLanguage(value: 'zh' | 'en') {
    language = value
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
    document.title = words[language].title
    for (const element of document.querySelectorAll<HTMLElement>('[data-copy]'))
      element.textContent = words[language][element.dataset.copy as CopyKey]
    languageButton.lang = language === 'en' ? 'zh-CN' : 'en'
    languageButton.textContent = language === 'en' ? '中文' : 'English'
    render()
  }
  try {
    const saved = localStorage.getItem('dsh-rc-language')
    if (saved === 'zh' || saved === 'en') language = saved
  } catch {
    /* Storage may be unavailable. */
  }
  setLanguage(language)
  languageButton.onclick = () => {
    setLanguage(language === 'en' ? 'zh' : 'en')
    try {
      localStorage.setItem('dsh-rc-language', language)
    } catch {
      /* The page still changes language. */
    }
  }

  function show(next: CopyKey) {
    if (status === next) return
    if (identity && status === 'compare') identity.open = false
    status = next
    render()
  }
  function finish(next: CopyKey) {
    finished = true
    clearStoredClaim()
    token = null
    claim = undefined
    retryKey = ''
    clearTimeout(timer)
    for (const controller of inFlight) controller.abort()
    inFlight.clear()
    show(next)
    if (next === 'approved' && !document.hidden) location.replace('/')
  }
  const post = (path: string, data: unknown) => {
    const Controller = globalThis.AbortController
    const controller = Controller ? new Controller() : null
    // A public entry can legitimately take several seconds to answer. A late response is ambiguous,
    // not proof the request failed, so give it enough time to arrive before offering a safe retry.
    const timeout = setTimeout(() => controller?.abort(), 30000)
    if (controller) inFlight.add(controller)
    return fetch(path, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller?.signal ?? AbortSignal.timeout?.(30000),
    }).finally(() => {
      clearTimeout(timeout)
      if (controller) inFlight.delete(controller)
    })
  }
  function newRetryKey() {
    try {
      if (crypto.randomUUID) return crypto.randomUUID()
      const bytes = crypto.getRandomValues(new Uint8Array(16))
      return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
    } catch {
      return Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    }
  }
  function refused(data: { code?: string } | null, submitting: boolean) {
    if (data?.code === 'fingerprint_mismatch') return finish('mismatch')
    if (data?.code === 'qr_invalid') return finish('qrInvalid')
    if (data?.code === 'claim_invalid') return finish('expired')
    if (data?.code === 'pairing_busy') return show('busy')
    if (submitting) finish('unknown')
    else show('network')
  }

  async function check() {
    if (!started || finished || running || document.hidden) return
    running = true
    clearTimeout(timer)
    let waiting = false
    try {
      if (!claim) {
        show('checking')
        const health = await post('/api/dsh-remote-connect/manage', { action: 'requests' })
        const bootstrap = !fingerprint && params.get('bootstrap') === '1' && !!token
        // An existing LAN-only cookie cannot authorize the public gateway.
        if (health.ok && !bootstrap) return finish('approved')
        if (!health.ok && (health.status !== 403 || (await health.json().catch(() => null))?.code !== 'unpaired'))
          return show('network')
        if (!token) return finish('qrInvalid')
        if (document.hidden) return
        let publicBootstrapKey: string | undefined
        if (bootstrap) {
          const readKey = () =>
            (
              window as Window & { dshCarryNative?: { getPairingBootstrapKey?(): string } }
            ).dshCarryNative?.getPairingBootstrapKey?.()
          if (!readKey())
            await new Promise<void>((resolve) => {
              const ready = () => {
                clearTimeout(bridgeTimeout)
                window.removeEventListener('dsh-rc-native-ready', ready)
                resolve()
              }
              const bridgeTimeout = setTimeout(ready, 1500)
              window.addEventListener('dsh-rc-native-ready', ready, { once: true })
            })
          publicBootstrapKey = readKey()
          if (!publicBootstrapKey) return show('network')
        }
        let model = ''
        try {
          const nativeName = (
            window as Window & { dshCarryNative?: { getDeviceName?(): string } }
          ).dshCarryNative?.getDeviceName?.()
          if (typeof nativeName === 'string' && nativeName.trim()) model = nativeName.trim()
        } catch {
          /* Optional native device name. */
        }
        if (!model) {
          try {
            model =
              (
                await (
                  navigator as Navigator & {
                    userAgentData?: { getHighEntropyValues(keys: string[]): Promise<{ model?: string }> }
                  }
                ).userAgentData?.getHighEntropyValues(['model'])
              )?.model || ''
          } catch {
            /* Optional device model. */
          }
        }
        if (document.hidden) return
        show('sending')
        if (location.hash) history.replaceState(null, '', location.pathname + location.search)
        if (!retryKey) retryKey = newRetryKey()
        const response = await post(
          '/rc/pair/request',
          fingerprint ? { token, model, fingerprint, retryKey } : { token, model, retryKey, publicBootstrapKey },
        )
        const data = await response.json().catch(() => null)
        if (!response.ok) return refused(data, true)
        if (
          !data ||
          typeof data.id !== 'string' ||
          !data.id ||
          typeof data.key !== 'string' ||
          !data.key ||
          !Number.isFinite(data.expiresAt)
        )
          return finish('unknown')
        claim = { id: data.id, key: data.key }
        storeClaim({ id: data.id, key: data.key, expiresAt: data.expiresAt })
        token = null
      }
      show('pending')
      if (document.hidden) return
      const response = await post('/rc/pair/claim', { id: claim.id, key: claim.key })
      const data = await response.json().catch(() => null)
      if (!response.ok) return refused(data, false)
      if (data?.state === 'approved') return finish('approved')
      if (data?.state === 'rejected') return finish('rejected')
      if (data?.state !== 'pending') return show('network')
      waiting = true
    } catch {
      // The request may have reached the computer even if the response was lost. Keep the ticket and
      // retry key: the Host returns the same pending claim for a retry, so approval cannot be stranded.
      show('network')
    } finally {
      running = false
      if (waiting && !document.hidden) timer = setTimeout(check, 1500)
    }
  }
  enter.onclick = check
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimeout(timer)
    else if (status === 'approved') location.replace('/')
    else if (claim || !canRetry()) void check()
  })

  if (fingerprint && params.has('fp') && params.get('fp') !== fingerprint) return finish('mismatch')
  const target = document.getElementById('target-fingerprint')
  // Verify the pinned public key before enabling the public confirmation button.
  if (pinned && target) {
    try {
      const binary = atob(pinned.replace(/-/g, '+').replace(/_/g, '/'))
      const der = Uint8Array.from(binary, (character) => character.charCodeAt(0))
      const digest = await crypto.subtle.digest('SHA-256', der)
      const derived = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 32)
      if (derived !== fingerprint) return show('mismatch')
      target.textContent = derived.toUpperCase().match(/.{4}/g)!.join('-')
    } catch {
      return show(
        globalThis.isSecureContext === false || location.protocol === 'http:' ? 'verifyHttps' : 'verifyUnavailable',
      )
    }
  }
  if (target) target.textContent = target.textContent.replace(/^(.{19})-/, '$1\n')
  function start() {
    started = true
    show('checking')
    return check()
  }
  if (confirm && token) {
    confirm.onclick = start
    confirm.disabled = false
    show('compare')
  } else await start()
}
