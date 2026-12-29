// Firefox content scripts run in an isolated world. Only expose explicitly registered callbacks.
type NativeMessage = Record<string, unknown>
interface NativePort {
  postMessage(message: NativeMessage): void
  onMessage: { addListener(handler: (message: NativeMessage) => void): void }
  onDisconnect: { addListener(handler: () => void): void }
}
declare const browser: {
  runtime: {
    connectNative(name: string): NativePort
    connect(options: { name: string }): NativePort & { disconnect(): void }
  }
}
declare function exportFunction(
  fn: (...args: unknown[]) => unknown,
  target: object,
  options: { defineAs: keyof import('../../src/shared/native-bridge.js').DshCarryNativeBridge },
): void
declare function cloneInto<T>(value: T, target: object): T
type GeckoWindow = Window & {
  wrappedJSObject?: Window &
    typeof globalThis & {
      dshCarryNative?: object
      __DSH_RC_CONNECTION__?: import('../../src/remote-runtime.js').RemoteRuntime
    }
}

declare const dom: typeof import('../../src/shared/host-dom.js').hostDom

;(() => {
  // biome-ignore lint/suspicious/noRedundantUseStrict: GeckoView executes this as a classic script.
  'use strict'
  const DEFAULT_NOTIFY_STATE = '{"enabled":false,"permissionGranted":false}'
  const SHIMMER_FIX_STYLE_ID = 'dsh-carry-android-shimmer-fix'
  // GeckoView composites the upstream shimmer's two opposite translate layers on different
  // frames, leaving ghost glyphs on Android. Keep the decorative copy stationary and sweep a
  // clip window over it instead, so there is no second moving text layer to fall out of sync.
  const SHIMMER_FIX_CSS = `
@keyframes dsh-carry-android-shimmer-clip {
  0% { clip-path: polygon(-25% 0%, 0% 0%, 0% 100%, -25% 100%); }
  66.6667%, 100% { clip-path: polygon(100% 0%, 125% 0%, 125% 100%, 100% 100%); }
}
[data-shimmer="true"] > [aria-hidden="true"] > span {
  transform: none !important;
  animation: dsh-carry-android-shimmer-clip 1.5s linear 0.3s infinite !important;
  -webkit-mask-image: none !important;
  mask-image: none !important;
}
[data-shimmer="true"] > [aria-hidden="true"] > span > span {
  transform: none !important;
  animation: none !important;
}
@media (prefers-reduced-motion: reduce) {
  [data-shimmer="true"] > [aria-hidden="true"] {
    display: none !important;
  }
  [data-shimmer="true"] > [aria-hidden="true"] > span {
    animation: none !important;
  }
}
`

  const DEFAULT_NETWORK_STATE = '{"physical":"unknown","vpn":false}'
  const VALID_PHYSICAL_TYPES = new Set(['wifi', 'ethernet', 'cellular', 'none', 'unknown'])

  function normalizeNetworkState(rawState: unknown, fallbackType: unknown) {
    if (typeof rawState === 'string' && rawState) {
      try {
        const parsed = JSON.parse(rawState)
        if (
          parsed &&
          typeof parsed === 'object' &&
          VALID_PHYSICAL_TYPES.has(parsed.physical) &&
          typeof parsed.vpn === 'boolean'
        ) {
          const obj = { physical: parsed.physical, vpn: parsed.vpn }
          return { obj, json: JSON.stringify(obj) }
        }
      } catch (_err) {
        // Fall through to legacy fallback synthesis.
      }
    }
    const lower = typeof fallbackType === 'string' ? fallbackType.trim().toLowerCase() : ''
    const obj =
      lower === 'wifi' || lower === 'ethernet' || lower === 'cellular' || lower === 'none'
        ? { physical: lower, vpn: false }
        : lower === 'vpn'
          ? { physical: 'unknown', vpn: true }
          : { physical: 'unknown', vpn: false }
    return { obj, json: JSON.stringify(obj) }
  }

  let state = {
    expectedOrigin: '',
    lanEntry: false,
    canReturnToPublic: false,
    routePreference: '',
    bridgeVersion: 1,
    platform: 'android',
    appVersion: '',
    availableAppVersion: '',
    bgNotifyState: DEFAULT_NOTIFY_STATE,
    deviceName: '',
    pairingBootstrapKey: '',
    networkType: 'unknown',
    networkState: DEFAULT_NETWORK_STATE,
  }
  let networkPaused = false
  let installed = false
  let shellCachedPending = false
  let shellCachedReported = false
  let bridgeObject: object | null = null
  let port: NativePort | null = null
  let workspace: MessagePort | undefined
  let route: ReturnType<typeof browser.runtime.connect> | undefined
  let routeGeneration = 0

  function reportShellCached() {
    if (shellCachedReported || !installed || !isAuthorizedOrigin()) return
    const origin = window.location.origin
    if (!origin?.startsWith('https://')) return
    if (postAction({ type: 'shellCached', origin })) {
      shellCachedReported = true
      shellCachedPending = false
    }
  }

  function onShellCachedEvent() {
    shellCachedPending = true
    reportShellCached()
  }

  function registerWorkspace(event: MessageEvent) {
    if (event.source !== window || event.origin !== state.expectedOrigin || !isAuthorizedOrigin()) return
    if (event.data?.type !== 'dsh-carry-workspace' || !event.ports[0]) return
    window.removeEventListener('message', registerWorkspace)
    workspace = event.ports[0]
    workspace.onmessage = ({ data }) => {
      if (data.generation === routeGeneration && isAuthorizedOrigin()) route?.postMessage(data)
    }
    postAction({ type: 'workspaceTransport', fingerprint: event.data.fingerprint })
  }

  function switchEntry(message: NativeMessage) {
    if (!workspace || !isAuthorizedOrigin()) return
    const generation = ++routeGeneration
    route?.disconnect()
    route = undefined
    if (message.key) {
      route = browser.runtime.connect({ name: `workspace:${message.key}` })
      route.onMessage.addListener((data) => {
        if (generation === routeGeneration && isAuthorizedOrigin()) workspace?.postMessage(data)
      })
      route.onDisconnect.addListener(() => {
        if (generation !== routeGeneration) return
        ++routeGeneration
        route = undefined
        workspace?.postMessage({ type: 'lost', generation: routeGeneration })
        postAction({ type: 'transportLost' })
      })
    }
    state.lanEntry = message.lanEntry === true
    workspace.postMessage({
      type: 'entry',
      generation,
      remote: !!route,
      entry: state.lanEntry ? 'lan' : 'public',
      resume: networkPaused,
    })
    networkPaused = false
  }

  function dispatchPageEvent(type: string) {
    try {
      const target = (window as GeckoWindow).wrappedJSObject || window
      target.dispatchEvent(new target.Event(type))
    } catch (_err) {
      try {
        window.dispatchEvent(new Event(type))
      } catch (_ignored) {
        // Best-effort page notification only.
      }
    }
  }

  function setNetworkPaused(paused: boolean) {
    if (paused === networkPaused) return
    networkPaused = paused
    dispatchPageEvent(paused ? 'offline' : 'online')
  }

  function syncPublicEntry() {
    if (!bridgeObject) return
    if (!state.canReturnToPublic) {
      Reflect.deleteProperty(bridgeObject, 'requestPublicEntry')
    } else {
      exportFunction(() => state.canReturnToPublic && postAction({ type: 'publicEntry' }), bridgeObject, {
        defineAs: 'requestPublicEntry',
      })
    }
  }

  function isAuthorizedOrigin() {
    return Boolean(state.expectedOrigin) && window.location.origin === state.expectedOrigin
  }

  function postAction(payload: NativeMessage) {
    if (!port || !isAuthorizedOrigin()) return false
    try {
      port.postMessage(payload)
      return true
    } catch (_err) {
      return false
    }
  }

  async function clearCarryAssetCaches() {
    const store = (typeof caches !== 'undefined' && caches) || (window as GeckoWindow).wrappedJSObject?.caches || null
    if (!store || typeof store.keys !== 'function' || typeof store.delete !== 'function') {
      return { ok: true, cleared: 0 }
    }
    const names = await store.keys()
    const targets = Array.from(names).filter((name) => typeof name === 'string' && name.startsWith('dsh-rc-assets'))
    await Promise.all(targets.map((name) => store.delete(name)))
    return { ok: true, cleared: targets.length }
  }

  function installShimmerFix() {
    if (typeof document === 'undefined' || !document) return
    if (document.getElementById(SHIMMER_FIX_STYLE_ID)) return
    const style = document.createElement('style')
    style.id = SHIMMER_FIX_STYLE_ID
    style.textContent = SHIMMER_FIX_CSS
    const host = document.head || document.documentElement
    if (host) host.appendChild(style)
  }

  // A global page unmounts the conversation and clears aria-selected in the sidebar.
  // Remember only the current row key, never a history of tabs or a chat's contents.
  let returnRow: string | null = null

  function rememberConversation(event: Event) {
    if (!isAuthorizedOrigin() || !(event.target as Element | null)?.closest?.(dom.navigationTrigger)) return
    if (document.querySelector(dom.globalPanel)) return
    const selected = document.querySelector(dom.sessionRow + dom.selected)
    const session = document.querySelector(dom.mainSession)
    returnRow =
      selected?.getAttribute('data-row-key') ||
      (session ? 'session:' + session.getAttribute('data-conversation-session') : null)
  }

  function visible(element: Element | null | undefined): element is Element {
    if (!element || element.closest(dom.hidden)) return false
    return element.getClientRects().length > 0 && window.getComputedStyle(element).visibility !== 'hidden'
  }

  function visibleControl(root: ParentNode, selector: string) {
    return Array.from(root.querySelectorAll<HTMLElement>(selector)).find(visible)
  }

  function focusedElement() {
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    return active
  }

  // Tapping More can expose several independent message rows.
  // Keep only their order, without retaining messages removed by the host.
  const actionOrder = new WeakMap<Element, number>()
  let actionSequence = 0
  function rememberActions(event: Event) {
    if (!isAuthorizedOrigin()) return
    const toggle = (event.target as Element | null)?.closest?.('button.carry-more')
    if (toggle) actionOrder.set(toggle, ++actionSequence)
  }

  function foldMessageActions() {
    let latest = null
    for (const toggle of document.querySelectorAll<HTMLButtonElement>(dom.expandedActions)) {
      if (!visible(toggle) || toggle.parentElement?.querySelector(dom.ongoingAction)) continue
      // Scrolled-away or covered rows must not swallow Back.
      const rect = toggle.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      if (!hit || !toggle.contains(hit)) continue
      if (!latest || (actionOrder.get(toggle) || 0) >= (actionOrder.get(latest) || 0)) latest = toggle
    }
    if (!latest) return false
    latest.click()
    return true
  }

  // Plugin details replace the list inside the same scroll viewport. Capture
  // before React handles the click, including navigation via the header itself.
  const pluginOffsets = new WeakMap<Element, number>()
  function trackPluginNavigation(event: Event) {
    if (!isAuthorizedOrigin()) return
    const panel = (event.target as Element | null)?.closest?.(dom.pluginPanel)
    if (!panel) return
    const row = (event.target as Element | null)?.closest(dom.pluginRow)
    if (row) {
      const body = row.closest(dom.pluginBody)
      if (body) pluginOffsets.set(panel, body.scrollTop)
      return
    }
    const offset = pluginOffsets.get(panel)
    if (
      !offset ||
      !(event.target as Element | null)?.closest(dom.headerButton) ||
      !(event.target as Element | null)?.closest(dom.pluginDetail)
    )
      return
    // Row settings have a separate back step to the package. Only restore
    // once the actual list is back, never on an intermediate detail page.
    let frames = 12
    const restore = () => {
      if (!panel.isConnected || pluginOffsets.get(panel) !== offset) return
      const body = panel.querySelector(dom.pluginBody)
      if (body?.querySelector(dom.pluginGroup)) {
        body.scrollTop = offset
        if (body.scrollTop >= offset - 1) {
          pluginOffsets.delete(panel)
          return
        }
      }
      if (--frames > 0) requestAnimationFrame(restore)
    }
    requestAnimationFrame(restore)
  }

  function backFromPanel(panel: Element) {
    // Use the page's navigation controls. A generic "close" inside a plugin might
    // close a document or stop a task instead of taking the user back.
    const back = visibleControl(panel, dom.panelBack)
    if (back) {
      back.click()
      return
    }
    // The collapsed drawer is inert but its Session rows remain mounted.
    const row =
      returnRow &&
      Array.from(document.querySelectorAll<HTMLElement>(dom.sessionRow)).find(
        (el) => el.getAttribute('data-row-key') === returnRow,
      )
    if (row) row.click()
    else document.querySelector<HTMLElement>(dom.sidebarOpener)?.click()
  }

  // Model detail panes supplied by plugins are groups, even if they contain
  // no menu items. Escape on the portal delegates one step to the host.

  function topPopup() {
    // Open shadow trees are invisible to document.querySelectorAll. Follow
    // only the focus path instead of walking every node in a long transcript.
    let focus = focusedElement()
    while (focus && focus.getRootNode() !== document) {
      const popup = focus.closest(dom.popups)
      if (popup && visible(popup)) return popup
      focus = (focus.getRootNode() as ShadowRoot).host ?? null
    }
    const layers = Array.from(document.querySelectorAll(dom.popups))
      .reverse()
      .filter((el) => el.getAttribute('data-shortcut-modal') !== 'sidebar' && visible(el))
    // A portalled menu can be outside its owning modal. Prefer the menu with
    // focus or an actual top-layer element over an unrelated background popup.
    const focused = layers.find((el) => el.contains(document.activeElement))
    const popover = document.getElementById('dsh-rc-connection-popover')
    return (
      layers.find((el) => el.matches(':popover-open, :modal') && (!focused || !el.contains(focused))) ||
      layers.find((el) => el.matches(dom.menus)) ||
      focused ||
      layers[0] ||
      (visible(popover) ? popover : undefined)
    )
  }

  function dismissPopup(popup: Element) {
    if (popup.id === 'dsh-rc-disconnected' && postAction({ type: 'openHostList' })) return
    if (popup.matches('#dsh-rc-attachments')) {
      ;(popup as HTMLDialogElement).close?.()
      return
    }
    if (popup.matches('.dsrc-dialog')) {
      const close = visibleControl(popup, '.dsrc-close')
      if (close) close.click()
      else (popup as HTMLDialogElement).requestClose?.()
      return
    }
    if (popup.matches(':popover-open')) {
      ;(popup as HTMLElement).hidePopover?.()
      return
    }
    // The host's menu capture listener handles submenus before the enclosing
    // modal. A slash / @ listbox keeps keyboard focus in the composer.
    const composer = popup.closest(dom.triggerMenu)?.closest(dom.composer)
    const active = (popup.getRootNode() as Document | ShadowRoot).activeElement
    const target = active && (popup.contains(active) || composer?.contains(active)) ? active : popup
    const escapeKey = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      composed: true,
      cancelable: true,
    })
    if (target.dispatchEvent(escapeKey) && popup.matches(dom.dialog)) (popup as HTMLDialogElement).requestClose?.()
  }

  function dismissSearch(panel: Element) {
    const clear = visibleControl(panel, dom.searchClear)
    if (clear) {
      clear.click()
      return true
    }
    // Restrict clearing to search controls, never editors, paths or drafts.
    // Folded docks and inactive tabs can keep their inputs mounted.
    const inputs = Array.from(panel.querySelectorAll<HTMLInputElement>(dom.searchField)).filter((input) => {
      if (!visible(input)) return false
      const box = input.getBoundingClientRect()
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === input
    })
    const openToggle = (input: HTMLInputElement) =>
      input.closest(dom.filesPage)?.querySelector<HTMLElement>(dom.searchToggle)
    const field =
      inputs.find((input) => input === document.activeElement) ||
      inputs.find((input) => input.value || visible(openToggle(input)))
    if (!field) return false
    const toggle = openToggle(field)
    if (field.value) {
      // Use the platform setter so React's input tracker sees a real change.
      // The stock clear button would focus the input and reopen the IME.
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      if (!setter) return false
      setter.call(field, '')
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    }
    field.blur()
    if (visible(toggle)) toggle.click()
    return true
  }

  // DSH and older plugins with custom non-modal panels still need their own
  // collapse controls. These handlers can consume Back but never authorize exit.
  function dismissWorkspaceLayer() {
    const alertClose = visibleControl(document, dom.alertClose)
    if (alertClose) {
      alertClose.click()
      return true
    }
    const left = document.querySelector(dom.leftDrawer)
    if (left) {
      const plugins = visibleControl(left, dom.expandedPlugins)
      if (!plugins && dismissSearch(left)) return true
      ;(
        plugins ||
        left.querySelector<HTMLElement>(dom.sidebarMask) ||
        left.querySelector<HTMLElement>(dom.sidebarToggle)
      )?.click()
      return true
    }
    const right = visibleControl(document, dom.rightDrawer)
    if (right) {
      if (dismissSearch(right)) return true
      const files = visibleControl(right, dom.filesNavigator)
      const toggle = files && visibleControl(right, dom.filesToggle)
      ;(toggle || visibleControl(right, dom.rightToggle))?.click()
      return true
    }
    // The reminder catalog is a plain list, not a role=menu popup. Only the
    // expanded trigger is a toggle; a single-task trigger would open a detail.
    const reminders = visibleControl(document, dom.reminderToggle)
    if (reminders) {
      reminders.click()
      return true
    }
    const panel = visibleControl(document, dom.globalPanel)
    if (panel) {
      backFromPanel(panel)
      return true
    }
    const sessionPanel = visibleControl(document, dom.sessionPanel)
    if (sessionPanel) {
      visibleControl(document, dom.sessionToggle)?.click()
      return true
    }
    // Better Sidebar keeps the workbench mounted even while folded. Use the
    // active header toggle (including its fallback), never a tab's close button.
    const bottom = visibleControl(document, dom.bottomToggle)
    if (bottom && !document.body.hasAttribute('data-dsh-sidebar-fullscreen')) {
      const dock = visibleControl(document, dom.bottomPanel)
      if (dock && dismissSearch(dock)) return true
      bottom.click()
      return true
    }
    const inspector = visibleControl(document, dom.trajectoryDetail)?.closest('aside')
    const close = inspector && visibleControl(inspector, dom.inspectorClose)
    if (close) {
      close.click()
      return true
    }
    // Only fold explicit composer controls. Never touch queue edits or inline
    // reasoning, tool results and other expandable parts of a message.
    const fold = visibleControl(document, dom.foldable)
    if (fold) {
      fold.click()
      return true
    }
    return foldMessageActions()
  }

  function mainConversation() {
    const views = Array.from(document.querySelectorAll(dom.main)).filter(visible)
    if (views.length !== 1) return null
    return views[0]
  }

  // The first React layout can be an unbound workspace picker. DSH assigns
  // an id even to a new blank chat. A mounted flow alone may still be replaying.
  function conversationReady(main: Element | null | undefined): boolean {
    if (!main?.getAttribute('data-conversation-session') || main.closest(dom.busy)) return false
    const phase = main.getAttribute('data-content-phase')
    if (phase !== main.closest(dom.phase)?.getAttribute('data-phase')) return false
    if (phase === 'hero') {
      const input = main.querySelector(dom.seatedInput)
      return !!input && !input.matches(dom.disabled)
    }
    if (phase !== 'active') return false
    // Renderers can replace a row but preserve the host's turn anchor or
    // tail. Keep this proof inside the visible main transcript. Neither a
    // nested side chat nor an empty loading/error container qualifies.
    const flow = visibleControl(main, dom.flow)
    if (!flow || flow.closest(dom.conversation) !== main || flow.closest(dom.busy)) return false
    const row = flow.querySelector(dom.turnAnchor)
    return !!row && row.closest(dom.conversation) === main
  }

  let revealTimer: ReturnType<typeof setTimeout> | null = null
  let revealObserver: MutationObserver | null = null

  function cleanupReveal() {
    if (revealTimer !== null) clearTimeout(revealTimer)
    revealTimer = null
    revealObserver?.disconnect()
    revealObserver = null
  }

  function reportBoot(payload: string) {
    let stage: unknown
    try {
      stage = JSON.parse(payload)?.stage
    } catch (_) {
      return false
    }
    const send = () => postAction({ type: 'reportBootState', payload })
    cleanupReveal()
    if (stage !== 'ready' || typeof document === 'undefined') return send()
    const waiting = () => {
      const main = document.querySelector(dom.main)
      if (!main || document.querySelector(dom.globalPanel) || conversationReady(main)) return false
      const input = main.querySelector(dom.seatedInput)
      if (main.getAttribute('data-conversation-session') && visible(input) && !input.matches(dom.disabled)) return false
      return (
        !main.hasAttribute('data-conversation-session') ||
        main.getAttribute('data-content-phase') === 'settling' ||
        !!main.querySelector(dom.flow)
      )
    }
    if (!waiting()) return send()
    if (!postAction({ type: 'reportBootState', payload: '{"stage":"opening","progress":0.95}' })) return false
    const finishReveal = () => {
      cleanupReveal()
      send()
    }
    revealObserver = new MutationObserver(() => {
      if (revealObserver && !waiting()) finishReveal()
    })
    revealObserver.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'data-conversation-session',
        'data-content-phase',
        'data-phase',
        'data-chat-turn',
        'data-chat-flow-key',
        'aria-busy',
        'disabled',
        'aria-disabled',
        'contenteditable',
        'hidden',
        'inert',
        'aria-hidden',
      ],
    })
    // A custom workspace may never render the standard composer or transcript.
    revealTimer = setTimeout(finishReveal, 5000)
    return true
  }

  // Only look at hit targets on Back, never watch mutations in a streaming chat.
  // This also catches non-ARIA plugin sheets mounted outside DSH's main column.
  function coveringLayer(main: Element) {
    const rect = main.getBoundingClientRect()
    for (const [x, y] of [
      [0.5, 0.5],
      [0.5, 0.9],
      [0.5, 0.1],
      [0.15, 0.5],
      [0.85, 0.5],
    ] as const) {
      const hit = document.elementFromPoint(rect.left + x * rect.width, rect.top + y * rect.height)
      if (
        !hit ||
        (!hit.closest?.('#dsh-rc-connection-popover') &&
          hit.closest?.('#dsh-rc-connection-status, [data-dsh-rc-nonblocking]'))
      )
        continue
      if (!main.contains(hit)) return hit
      for (let node: Element | null = hit; node && node !== main; node = node.parentElement) {
        if (window.getComputedStyle(node).position === 'fixed') return node
      }
    }
    return null
  }

  function handleSessionBack() {
    if (typeof document === 'undefined') return false
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {})
      return true
    }
    const popup = topPopup()
    if (popup) {
      dismissPopup(popup)
      return true
    }
    const expanded = visibleControl(document, dom.expandedPopup)
    if (expanded) {
      expanded.click()
      return true
    }
    if (dismissWorkspaceLayer()) return true
    const main = mainConversation()
    const cover = main && coveringLayer(main)
    if (cover) {
      // Never guess at an unlabeled close button or remove plugin DOM.
      const layer = cover.closest(dom.overlay) || cover
      const back = visibleControl(layer, dom.overlayBack)
      if (back) back.click()
      else dismissPopup(layer)
      return true
    }
    const frame = main?.closest(dom.phase)
    const detail = frame && visibleControl(frame, dom.detailBack)
    if (detail) {
      detail.click()
      return true
    }
    // DSH pins chat first. In a narrow header the active view can be in More,
    // leaving every visible tab unselected. Ignore all other tablists.
    const chat = visibleControl(frame || document, dom.chatTab)
    if (chat?.getAttribute('aria-selected') === 'false' && !(chat as HTMLButtonElement).disabled) {
      chat.click()
      return true
    }
    // A side conversation or subagent exposes its parent before the current
    // title. Follow the nearest parent, without drilling into message links.
    const parent = frame && Array.from(frame.querySelectorAll<HTMLElement>(dom.parentChat)).filter(visible).at(-1)
    if (parent) {
      parent.click()
      return true
    }
    return false
  }

  // A negative answer from a page listener only means "I did not handle it".
  // Prove home independently, twice if a page listener took the request.
  let pendingBack: { id: string; home: number; history: boolean; url: string } | null = null
  let homeGeneration = 0
  const homeKeys = new WeakMap<Element, { session: string | null; phase: string | null; generation: number }>()

  function confirmedHome() {
    if (
      typeof document === 'undefined' ||
      document.hidden ||
      document.fullscreenElement ||
      revealTimer !== null ||
      revealObserver !== null ||
      document.readyState === 'loading' ||
      topPopup() ||
      window.getSelection()?.isCollapsed === false
    )
      return 0
    if (visibleControl(document, dom.blockingLayer)) return 0

    const main = mainConversation()
    if (!main || !conversationReady(main)) return 0
    const frame = main.closest(dom.phase)
    const phase = main.getAttribute('data-content-phase')
    if (!frame?.querySelector(dom.headerLeading) || coveringLayer(main)) return 0
    const composer = visibleControl(main, dom.seatedComposer)
    if (!composer || composer.closest(dom.main) !== main) return 0
    const box = composer.getBoundingClientRect()
    if (!composer.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))) return 0
    const session = main.getAttribute('data-conversation-session')
    const tabs = visibleControl(frame, dom.tabs)
    if (phase === 'hero') {
      if (tabs || !visibleControl(composer, dom.input)) return 0
    } else if (phase === 'active') {
      if (tabs && visibleControl(tabs, dom.chatTab)?.getAttribute('aria-selected') !== 'true') return 0
    } else {
      return 0
    }

    // A local sequence number lets Android compare presses without sending
    // Session ids, URLs or any conversation text over the bridge.
    const previous = homeKeys.get(main)
    if (previous && previous.session === session && previous.phase === phase) return previous.generation
    homeKeys.set(main, { session, phase, generation: ++homeGeneration })
    return homeGeneration
  }

  function finishBack(id: string, consumed: unknown) {
    const query = pendingBack
    if (!query || query.id !== id) return
    pendingBack = null
    const reply: NativeMessage = { type: 'backResult', id, consumed: consumed === true }
    if (consumed === false && query.url === window.location.href) {
      if (query.home && confirmedHome() === query.home) reply.chatHome = query.home
      else if (query.history) reply.history = true
    }
    postAction(reply)
  }

  // Lexical uses a DOM range, whereas native text fields keep an independent
  // selection. Only move the caret. Do not focus, blur, edit or emit input.
  function collapseEditorSelection() {
    if (document.hidden || !document.hasFocus()) return false
    const field = focusedElement()
    if (!field?.closest(dom.editor)) return false
    if (field.matches('input, textarea')) {
      const editor = field as HTMLInputElement | HTMLTextAreaElement
      const end = editor.selectionEnd
      if (end == null || end === editor.selectionStart) return false
      editor.setSelectionRange(end, end)
      return true
    }
    if (!(field as HTMLElement).isContentEditable) return false
    const selection = window.getSelection()
    if (
      !selection?.rangeCount ||
      selection.isCollapsed ||
      !field.contains(selection.anchorNode) ||
      !field.contains(selection.focusNode)
    )
      return false
    selection.collapseToEnd()
    return true
  }

  function dispatchBack(id: string) {
    pendingBack = null
    const pageWin = (window as GeckoWindow).wrappedJSObject || window
    // Opt-in for plugin-owned layers, including shadow DOM and canvas views.
    // A listener that dismisses one layer calls preventDefault synchronously.
    if (typeof document !== 'undefined') {
      // Gecko may hide its floating ActionMode while the range is still
      // selected (e.g. after scrolling). Collapse only the range, never text.
      const selection = window.getSelection()
      const editorHandled = collapseEditorSelection()
      if (editorHandled || (selection && !selection.isCollapsed && selection.rangeCount)) {
        if (!editorHandled) selection?.collapseToEnd()
        postAction({ type: 'backResult', id, consumed: true })
        return
      }
      const options = { cancelable: true }
      const init = typeof cloneInto === 'function' ? cloneInto(options, pageWin) : options
      if (!pageWin.dispatchEvent(new pageWin.CustomEvent('dsh-rc-before-back', init)) || handleSessionBack()) {
        postAction({ type: 'backResult', id, consumed: true })
        return
      }
    }
    const home = confirmedHome()
    // Only a separate web document can delegate to Gecko history. Missing
    // elements in a still-mounted DSH shell are never an instruction to leave.
    const history =
      !home &&
      typeof document !== 'undefined' &&
      document.readyState === 'complete' &&
      window.location.pathname !== '/' &&
      !document.querySelector(dom.shell)
    pendingBack = { id, home, history, url: window.location.href }
    const payload = { detail: { id, handled: false }, cancelable: true }
    const init = typeof cloneInto === 'function' ? cloneInto(payload, pageWin) : payload
    const ev = new pageWin.CustomEvent('dsh-rc-native-back', init)
    if (pageWin.dispatchEvent(ev) && !ev.detail?.handled) finishBack(id, false)
  }

  let restoreTimer: ReturnType<typeof setTimeout> | null = null
  let restoreObserver: MutationObserver | null = null
  // Every start/cancel bumps the token so a stale attempt can never post a result for a newer restore.
  let restoreToken = 0
  let activeRestoreId = ''

  function cleanupRestore() {
    restoreToken += 1
    activeRestoreId = ''
    if (restoreTimer !== null) clearTimeout(restoreTimer)
    restoreTimer = null
    if (restoreObserver) {
      try {
        restoreObserver.disconnect()
      } catch (_err) {
        // Ignore observer disconnect errors.
      }
      restoreObserver = null
    }
  }

  function cancelRestore(id: string) {
    if (id && id !== activeRestoreId) return
    cleanupRestore()
  }

  // Server-rendered denial/error/pairing pages share the origin but have no workspace shell.
  function workspaceDocument() {
    if (typeof document === 'undefined' || !document?.querySelector) return false
    try {
      return Boolean(document.querySelector(dom.shell))
    } catch (_err) {
      return false
    }
  }

  function findChatScroller(main: Element | null | undefined) {
    const flow = main?.querySelector?.(dom.flow)
    if (!flow) return null
    let node: Element | null = flow
    while (node && node !== document.documentElement) {
      if (
        typeof node.scrollHeight === 'number' &&
        typeof node.clientHeight === 'number' &&
        node.scrollHeight > node.clientHeight + 2
      ) {
        return node
      }
      if (node === main) break
      node = node.parentElement
    }
    return flow
  }

  function readComposerDraft(input: HTMLElement | null) {
    if (!input) return { draftText: '', draftRestorable: false }
    const tag = (input.tagName || '').toUpperCase()
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const field = input as HTMLInputElement | HTMLTextAreaElement
      const value = field.value ?? ''
      const restorable = !field.disabled && !field.readOnly
      return { draftText: value, draftRestorable: restorable }
    }
    const editable = input.isContentEditable === true || input.getAttribute?.('contenteditable') === 'true'
    if (editable) {
      const hasRichNodes = Boolean(input.querySelector?.(dom.richDraft))
      // biome-ignore lint/performance/useDomNodeTextContent: innerText preserves line breaks between editor blocks.
      const raw = input.innerText ?? input.textContent ?? ''
      const normalized = raw.replace(/\u200B/g, '').trim() === '' ? '' : raw.replace(/\r\n/g, '\n')
      const disabled = input.getAttribute?.('aria-disabled') === 'true'
      return { draftText: normalized, draftRestorable: !hasRichNodes && !disabled }
    }
    return { draftText: '', draftRestorable: false }
  }

  function countComposerAttachments(composer: Element | null) {
    if (!composer) return 0
    let fileInputCount = 0
    try {
      for (const fi of composer.querySelectorAll<HTMLInputElement>(dom.fileInput)) {
        if (fi.files && typeof fi.files.length === 'number') fileInputCount += fi.files.length
      }
    } catch (_err) {
      // Ignore query failures on stub DOMs.
    }
    let visualCount = 0
    try {
      visualCount = composer.querySelectorAll(dom.attachment).length
    } catch (_err) {
      visualCount = 0
    }
    try {
      const previewButtons = composer.querySelectorAll(dom.previewButton).length
      if (previewButtons > visualCount) visualCount = previewButtons
    } catch (_err) {
      // :has() may be unsupported in minimal test stubs.
    }
    return Math.max(fileInputCount, visualCount)
  }

  function inspectPageState() {
    if (typeof document === 'undefined' || !document) {
      return {
        recognized: false,
        path: '/',
        draftText: '',
        draftRestorable: false,
        attachmentCount: 0,
        attachmentsRestorable: false,
        uploading: false,
        scrollTop: 0,
        scrollHeight: 0,
        atBottom: true,
      }
    }
    const path = (window.location.pathname || '/') + (window.location.search || '') + (window.location.hash || '')
    const main = document.querySelector?.(dom.main) || null
    const sessionId = main?.getAttribute?.('data-conversation-session') || null
    const composer = main?.querySelector(dom.composerCandidates) ?? null
    const input = composer?.querySelector<HTMLElement>(dom.input) ?? null
    const snapshot = sessionId
      ? (window as GeckoWindow).wrappedJSObject?.__DSH_RC_CONNECTION__?.sessionDraft?.(sessionId)
      : undefined
    const host = snapshot && snapshot !== 'blocked' ? JSON.parse(snapshot) : null
    const recognized = Boolean(sessionId && input && snapshot !== 'blocked' && !main?.closest?.(dom.hidden))
    const draft = readComposerDraft(input)
    const draftText = typeof host?.draft === 'string' ? host.draft : draft.draftText
    const draftRestorable = draft.draftRestorable && !host?.rich
    const attachmentCount = Math.max(countComposerAttachments(composer), host?.attachments ?? 0)
    const uploading = Boolean(
      host?.busy ||
        composer?.querySelector(dom.uploading) ||
        document.documentElement?.hasAttribute?.('data-dsh-rc-writing'),
    )
    const scroller = findChatScroller(main)
    const scrollTop = Math.max(0, Math.round(Number(scroller?.scrollTop) || 0))
    const scrollHeight = Math.max(0, Math.round(Number(scroller?.scrollHeight) || 0))
    const clientHeight = Math.max(0, Math.round(Number(scroller?.clientHeight) || 0))
    const atBottom = scrollHeight <= clientHeight + 8 || scrollHeight - scrollTop - clientHeight <= 24
    let modalOpen = false
    try {
      modalOpen = Boolean(topPopup() || visibleControl(document, dom.blockingLayer))
    } catch (_err) {
      modalOpen = false
    }
    return {
      recognized,
      path,
      sessionId,
      draftText,
      draftRestorable,
      attachmentCount,
      attachmentsRestorable: attachmentCount === 0,
      uploading,
      scrollTop,
      scrollHeight,
      atBottom,
      modalOpen,
    }
  }

  function applyComposerDraft(input: HTMLElement, session: string, text: string) {
    const current = readComposerDraft(input)
    if (!current.draftRestorable || (current.draftText && current.draftText !== text)) return false
    const result = (window as GeckoWindow).wrappedJSObject?.__DSH_RC_CONNECTION__?.sessionDraft?.(session, text)
    if (result !== undefined) return result === 'restored'
    if (current.draftText === text) return true
    // Legacy editors must accept an actual edit. Never replace their DOM behind the editor's back.
    const tag = (input.tagName || '').toUpperCase()
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const proto =
        tag === 'TEXTAREA' && typeof HTMLTextAreaElement !== 'undefined'
          ? HTMLTextAreaElement.prototype
          : typeof HTMLInputElement !== 'undefined'
            ? HTMLInputElement.prototype
            : null
      const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set
      if (setter) setter.call(input, text)
      else (input as HTMLInputElement | HTMLTextAreaElement).value = text
      input.dispatchEvent?.(new Event('input', { bubbles: true, composed: true }))
      return readComposerDraft(input).draftText === text
    }
    const editable = input.isContentEditable === true || input.getAttribute?.('contenteditable') === 'true'
    if (!editable) return false
    try {
      input.focus()
      return (
        document.activeElement === input &&
        document.execCommand('insertText', false, text) &&
        readComposerDraft(input).draftText === text
      )
    } catch {
      return false
    }
  }

  function startRestorePageState(raw: unknown, id: string) {
    cleanupRestore()
    if (!raw || typeof raw !== 'object' || typeof document === 'undefined') {
      if (id)
        postAction({
          type: 'restorePageStateResult',
          id,
          ok: false,
          draftRestored: false,
          scrollRestored: false,
          workspace: true,
        })
      return
    }
    const payload = raw as NativeMessage
    const wantSession = typeof payload.sessionId === 'string' && payload.sessionId ? payload.sessionId : null
    const wantDraft = typeof payload.draftText === 'string' ? payload.draftText : ''
    const wantScroll =
      typeof payload.scrollTop === 'number' && payload.scrollTop > 0 && payload.atBottom === false
        ? Math.round(payload.scrollTop)
        : 0
    if (!wantSession && !wantDraft && !wantScroll) {
      if (id)
        postAction({
          type: 'restorePageStateResult',
          id,
          ok: true,
          draftRestored: true,
          scrollRestored: true,
          workspace: true,
        })
      return
    }
    activeRestoreId = id
    const token = restoreToken
    let sessionRequested = false
    let draftRestored = !wantDraft
    let scrollRestored = !wantScroll
    const deadline = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 6000

    const attempt = () => {
      if (token !== restoreToken) return
      if (!isAuthorizedOrigin()) {
        cleanupRestore()
        return
      }
      const main = document.querySelector?.(dom.main) || null
      if (
        wantSession &&
        main &&
        main.getAttribute?.('data-conversation-session') !== wantSession &&
        !sessionRequested
      ) {
        const page = (window as GeckoWindow).wrappedJSObject
        if (page) {
          const event = new page.CustomEvent('dsh-rc-restore-session', { detail: wantSession, cancelable: true })
          sessionRequested = !page.dispatchEvent(event)
        }
        if (!sessionRequested) {
          const row = Array.from(document.querySelectorAll?.<HTMLElement>(dom.sessionRow) || []).find(
            (el) => el.getAttribute?.('data-row-key') === 'session:' + wantSession,
          )
          if (row) {
            sessionRequested = true
            row.click?.()
          }
        }
      }
      const sessionMatched =
        !!main &&
        !main.closest?.(dom.hidden) &&
        (wantSession ? main.getAttribute('data-conversation-session') === wantSession : !wantDraft)
      if (sessionMatched) {
        if (!draftRestored && wantDraft && wantSession) {
          const input = main.querySelector<HTMLElement>(dom.inputCandidates)
          if (input && (!input.closest || input.closest(dom.conversation) === main)) {
            draftRestored = applyComposerDraft(input, wantSession, wantDraft)
          }
        }
        if (!scrollRestored && wantScroll > 0) {
          const scroller = findChatScroller(main)
          if (scroller && (scroller.scrollHeight > scroller.clientHeight || conversationReady(main))) {
            scroller.scrollTop = wantScroll
            scrollRestored = Math.abs(scroller.scrollTop - wantScroll) <= 2
          }
        }
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      if ((sessionMatched && draftRestored && scrollRestored) || now >= deadline) {
        // The keyboard and reflow can change the scroll range. Keep a restored draft on its session.
        const ok = sessionMatched && draftRestored
        const workspace = workspaceDocument()
        cleanupRestore()
        postAction({
          type: 'restorePageStateResult',
          id,
          ok,
          draftRestored,
          scrollRestored,
          workspace,
        })
        return
      }
      if (restoreTimer !== null) clearTimeout(restoreTimer)
      restoreTimer = setTimeout(attempt, 180)
    }

    if (typeof MutationObserver === 'function') {
      const root = document.body || document.documentElement
      if (root) {
        restoreObserver = new MutationObserver(() => {
          if (restoreObserver || restoreTimer !== null) attempt()
        })
        restoreObserver.observe(root, { childList: true, subtree: true })
      }
    }
    attempt()
  }

  function installBridge() {
    if (installed || !isAuthorizedOrigin()) return
    const pageWin = (window as GeckoWindow).wrappedJSObject
    if (!pageWin || typeof exportFunction !== 'function') return
    installShimmerFix()

    const bridge = new pageWin.Object()
    bridgeObject = bridge
    syncPublicEntry()
    exportFunction(
      function getBridgeVersion() {
        return isAuthorizedOrigin() ? state.bridgeVersion : 0
      },
      bridge,
      { defineAs: 'getBridgeVersion' },
    )
    exportFunction(
      function getPlatform() {
        return isAuthorizedOrigin() ? state.platform : ''
      },
      bridge,
      { defineAs: 'getPlatform' },
    )
    exportFunction(
      function getAppVersion() {
        return isAuthorizedOrigin() ? state.appVersion : ''
      },
      bridge,
      { defineAs: 'getAppVersion' },
    )
    exportFunction(() => (isAuthorizedOrigin() ? state.availableAppVersion : ''), bridge, {
      defineAs: 'getAvailableAppVersion',
    })
    exportFunction(
      function setKeepScreenOn(enabled: unknown) {
        if (!isAuthorizedOrigin()) return false
        return postAction({ type: 'setKeepScreenOn', enabled: Boolean(enabled) })
      },
      bridge,
      { defineAs: 'setKeepScreenOn' },
    )
    exportFunction(
      function openPreview(url: unknown) {
        if (!isAuthorizedOrigin() || typeof url !== 'string') return false
        const trimmed = url.trim()
        if (!trimmed) return false
        return postAction({ type: 'openPreview', url: trimmed })
      },
      bridge,
      { defineAs: 'openPreview' },
    )
    exportFunction(() => isAuthorizedOrigin() && postAction({ type: 'accessRevoked' }), bridge, {
      defineAs: 'reportAccessRevoked',
    })
    exportFunction(
      function openHostList(mode: unknown) {
        if (!isAuthorizedOrigin()) return
        postAction({ type: 'openHostList', pick: mode === 'pick' })
      },
      bridge,
      { defineAs: 'openHostList' },
    )
    exportFunction(() => (isAuthorizedOrigin() ? state.routePreference : ''), bridge, {
      defineAs: 'getRoutePreference',
    })
    exportFunction(
      function openAppSettings(section: unknown) {
        if (!isAuthorizedOrigin()) return false
        return postAction({ type: 'openAppSettings', routes: section === 'routes' })
      },
      bridge,
      { defineAs: 'openAppSettings' },
    )
    exportFunction(
      function openAppUpdate() {
        if (!isAuthorizedOrigin()) return false
        return postAction({ type: 'openAppUpdate' })
      },
      bridge,
      { defineAs: 'openAppUpdate' },
    )
    exportFunction(
      function getBackgroundNotifyState() {
        return isAuthorizedOrigin() ? state.bgNotifyState : DEFAULT_NOTIFY_STATE
      },
      bridge,
      { defineAs: 'getBackgroundNotifyState' },
    )
    exportFunction(
      function setBackgroundNotifyEnabled(enabled: unknown) {
        if (!isAuthorizedOrigin()) return false
        return postAction({ type: 'setBackgroundNotifyEnabled', enabled: Boolean(enabled) })
      },
      bridge,
      { defineAs: 'setBackgroundNotifyEnabled' },
    )
    if (state.pairingBootstrapKey && window.location.pathname === '/pair') {
      exportFunction(
        function getPairingBootstrapKey() {
          return isAuthorizedOrigin() && window.location.pathname === '/pair' ? state.pairingBootstrapKey : ''
        },
        bridge,
        { defineAs: 'getPairingBootstrapKey' },
      )
    }
    exportFunction(
      function getDeviceName() {
        return isAuthorizedOrigin() ? state.deviceName : ''
      },
      bridge,
      { defineAs: 'getDeviceName' },
    )
    exportFunction(
      function reportBootState(jsonPayload: unknown) {
        if (!isAuthorizedOrigin() || typeof jsonPayload !== 'string') return false
        return reportBoot(jsonPayload)
      },
      bridge,
      { defineAs: 'reportBootState' },
    )
    exportFunction(
      function reportLaunchTiming(jsonPayload: unknown) {
        if (!isAuthorizedOrigin() || typeof jsonPayload !== 'string') return false
        return postAction({ type: 'reportLaunchTiming', payload: jsonPayload })
      },
      bridge,
      { defineAs: 'reportLaunchTiming' },
    )
    exportFunction(
      function getNetworkType() {
        return isAuthorizedOrigin() ? state.networkType : ''
      },
      bridge,
      { defineAs: 'getNetworkType' },
    )
    exportFunction(
      function getNetworkState() {
        return isAuthorizedOrigin() ? state.networkState : ''
      },
      bridge,
      { defineAs: 'getNetworkState' },
    )
    exportFunction(
      function replyBack(requestId: unknown, consumed: unknown) {
        if (!isAuthorizedOrigin() || typeof requestId !== 'string' || !requestId) return
        finishBack(requestId, consumed)
      },
      bridge,
      { defineAs: 'replyBack' },
    )

    try {
      Object.defineProperty(pageWin, 'dshCarryNative', {
        value: bridge,
        configurable: false,
        enumerable: false,
        writable: false,
      })
    } catch (_err) {
      pageWin.dshCarryNative = bridge
    }
    installed = true
    if (typeof document !== 'undefined') {
      const reportPage = () => {
        const page = document.documentElement?.getAttribute?.('data-dsh-carry-page')
        if (page === 'denied' || page === 'unavailable' || page === 'revoked') postAction({ type: 'entryError', page })
      }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', reportPage, { once: true })
      else reportPage()
      document.addEventListener('click', rememberConversation, true)
      document.addEventListener('click', trackPluginNavigation, true)
      document.addEventListener('click', rememberActions, true)
    }
    if (shellCachedPending) reportShellCached()
    dispatchPageEvent('dsh-rc-native-ready')
  }

  const shellEventTarget =
    typeof window.addEventListener === 'function' ? window : (window as GeckoWindow).wrappedJSObject
  shellEventTarget?.addEventListener?.('dsh-rc-shell-cached', onShellCachedEvent)

  // Only sessions that explicitly register the native delegate (SessionWebViewActivity's main
  // session) will answer this connection; PreviewActivity and popups fail silently with no bridge.
  try {
    port = browser.runtime.connectNative('dshCarryNative')
  } catch (_err) {
    shellEventTarget?.removeEventListener?.('dsh-rc-shell-cached', onShellCachedEvent)
    return
  }

  port.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return
    if (message.type === 'init') {
      const origin = typeof message.expectedOrigin === 'string' ? message.expectedOrigin : ''
      if (!origin || window.location.origin !== origin) return
      const networkType =
        typeof message.networkType === 'string' && message.networkType ? message.networkType : 'unknown'
      const normalized = normalizeNetworkState(message.networkState, networkType)
      state = {
        expectedOrigin: origin,
        lanEntry: message.lanEntry === true,
        canReturnToPublic: message.canReturnToPublic === true,
        routePreference: typeof message.routePreference === 'string' ? message.routePreference : '',
        bridgeVersion: typeof message.bridgeVersion === 'number' ? message.bridgeVersion : 1,
        platform: typeof message.platform === 'string' ? message.platform : 'android',
        appVersion: typeof message.appVersion === 'string' ? message.appVersion : '',
        availableAppVersion: typeof message.availableAppVersion === 'string' ? message.availableAppVersion : '',
        bgNotifyState: typeof message.bgNotifyState === 'string' ? message.bgNotifyState : DEFAULT_NOTIFY_STATE,
        pairingBootstrapKey: typeof message.pairingBootstrapKey === 'string' ? message.pairingBootstrapKey : '',
        deviceName: typeof message.deviceName === 'string' ? message.deviceName : '',
        networkType,
        networkState: normalized.json,
      }
      if (message.liveRoutes === true) window.addEventListener('message', registerWorkspace)
      installBridge()
    } else if (message.type === 'switchEntry') {
      switchEntry(message)
    } else if (message.type === 'state') {
      if (typeof message.availableAppVersion === 'string') state.availableAppVersion = message.availableAppVersion
      if (typeof message.routePreference === 'string' && state.routePreference !== message.routePreference) {
        state.routePreference = message.routePreference
        if (installed && isAuthorizedOrigin()) dispatchPageEvent('dsh-rc-route-preference')
      }
      if (typeof message.bgNotifyState === 'string') {
        state.bgNotifyState = message.bgNotifyState
      }
      if (typeof message.canReturnToPublic === 'boolean' && message.canReturnToPublic !== state.canReturnToPublic) {
        state.canReturnToPublic = message.canReturnToPublic
        syncPublicEntry()
      }
      if (installed && isAuthorizedOrigin()) dispatchPageEvent('dsh-rc-native-state')
    } else if (message.type === 'lanUnavailable') {
      if (isAuthorizedOrigin() && state.lanEntry) {
        if (typeof message.networkState === 'string' && message.networkState) {
          const normalized = normalizeNetworkState(message.networkState, message.networkType || state.networkType)
          state.networkState = normalized.json
        } else {
          state.networkType = 'none'
          state.networkState = '{"physical":"none","vpn":false}'
        }
        setNetworkPaused(true)
      }
    } else if (message.type === 'networkChanged') {
      if (isAuthorizedOrigin()) {
        if (typeof message.networkType === 'string' && message.networkType) {
          state.networkType = message.networkType
        }
        const normalized = normalizeNetworkState(message.networkState, state.networkType)
        state.networkState = normalized.json
        const phys = normalized.obj.physical
        const vpn = normalized.obj.vpn
        const lanUnavailable = message.lanReachable === false || (phys === 'cellular' && !vpn)
        setNetworkPaused(phys === 'none' || (state.lanEntry && lanUnavailable))
        dispatchPageEvent('dsh-rc-network-changed')
      }
    } else if (message.type === 'probeDirect') {
      const id = message.id
      if (!isAuthorizedOrigin() || typeof id !== 'number') return
      const probe = async () => (window as GeckoWindow).wrappedJSObject?.__DSH_RC_CONNECTION__?.measureRoute?.('direct')
      void probe()
        .catch(() => undefined)
        .then((ms) => {
          postAction({ type: 'directSample', id, ms: typeof ms === 'number' && Number.isFinite(ms) ? ms : null })
        })
    } else if (message.type === 'inspectPageState') {
      const id = typeof message.id === 'string' ? message.id : ''
      if (!id) return
      if (!isAuthorizedOrigin()) {
        postAction({ type: 'pageStateResult', id, recognized: false })
        return
      }
      try {
        postAction({ type: 'pageStateResult', id, ...inspectPageState() })
      } catch (_err) {
        postAction({ type: 'pageStateResult', id, recognized: false })
      }
    } else if (message.type === 'restorePageState') {
      if (isAuthorizedOrigin()) {
        startRestorePageState(message.state, typeof message.id === 'string' ? message.id : '')
      }
    } else if (message.type === 'cancelPageStateRestore') {
      cancelRestore(typeof message.id === 'string' ? message.id : '')
    } else if (message.type === 'imeHidden') {
      if (installed && isAuthorizedOrigin()) collapseEditorSelection()
    } else if (message.type === 'clearAssetCaches') {
      const id = typeof message.id === 'string' ? message.id : ''
      if (!isAuthorizedOrigin()) {
        postAction({ type: 'clearAssetCachesResult', id, ok: false, cleared: 0 })
        return
      }
      clearCarryAssetCaches().then(
        (result) => postAction({ type: 'clearAssetCachesResult', id, ok: result.ok, cleared: result.cleared }),
        () => postAction({ type: 'clearAssetCachesResult', id, ok: false, cleared: 0 }),
      )
    } else if (message.type === 'backPress') {
      const id = typeof message.id === 'string' ? message.id : ''
      if (!id) return
      if (!installed || !isAuthorizedOrigin()) {
        postAction({ type: 'backResult', id, consumed: false })
        return
      }
      try {
        dispatchBack(id)
      } catch (_err) {
        pendingBack = null
        postAction({ type: 'backResult', id, consumed: false })
      }
    }
  })

  port.onDisconnect.addListener(() => {
    ++routeGeneration
    route?.disconnect()
    workspace?.close()
    shellEventTarget?.removeEventListener?.('dsh-rc-shell-cached', onShellCachedEvent)
    cleanupReveal()
    cleanupRestore()
    pendingBack = null
    port = null
    if (isAuthorizedOrigin()) setNetworkPaused(false)
  })
})()
