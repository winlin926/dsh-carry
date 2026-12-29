import { createLoaderObserver, readGraph, type Graph } from './host-loader.js'
import { createBootScreen } from '../boot-screen.js'
import { hostDom } from '../shared/host-dom.js'
import { getNativeBridge, isNativeShell as isNativeUserAgent } from '../shared/native-bridge.js'
import type { RemoteRuntime } from '../remote-runtime.js'
import type { LaunchTimingMark } from './launch-timing.js'
import type { SayFn } from './types.js'

type NativeBootStage = 'connecting' | 'downloading' | 'updating' | 'opening' | 'ready' | 'failed'

export function installBootProgress(options: {
  globals: Record<string, any>
  transport: Record<string, any>
  connection: RemoteRuntime
  originalFetch: typeof fetch
  language: 'zh' | 'en'
  say: SayFn
  timing?: LaunchTimingMark
}): void {
  const { globals, transport, connection, originalFetch, language, say, timing } = options
  const started = performance.now()
  // The native shell owns its own launch screen; only ordinary browsers mount the Web boot DOM.
  const isNativeShell = getNativeBridge() !== null || isNativeUserAgent()
  const nativeDeviceName = (): string => {
    try {
      const value = getNativeBridge()?.getDeviceName?.()
      return typeof value === 'string' ? value.trim() : ''
    } catch {
      return ''
    }
  }
  let phase: 'checking' | 'loading' | 'initializing' | 'ready' | 'failed' = 'checking'
  let result: 'unknown' | 'pending' | 'ready' | 'failed' = 'unknown'
  let observedBoot = false
  let completedResources = 0
  const errors: string[] = []
  let failureSummary = ''
  const resources: Array<{
    origin: string
    path: string
    rev?: string
    result: 'loaded' | 'error'
    durationMs: number
  }> = []

  const resourceAddress = (value: string): { origin: string; path: string; rev?: string } => {
    try {
      const url = new URL(value, location.href)
      const rev = url.searchParams.get('rev')
      return {
        origin: url.origin.slice(0, 120),
        path: url.pathname.replace(/(\/rc\/(?:workspace-preview|app-download)\/).*/i, '$1[redacted]').slice(0, 160),
        ...(rev && /^[\w-]{1,64}$/.test(rev) ? { rev } : {}),
      }
    } catch {
      return { origin: '', path: '' }
    }
  }
  const recordError = (message: string): void => {
    if (errors.length < 6 && !errors.includes(message)) errors.push(message)
  }

  let reported = 0
  let reportTimer: ReturnType<typeof setTimeout> | undefined
  const sendReport = (): void => {
    if (reported >= 3) return
    reported += 1
    const deviceName = nativeDeviceName()
    const report = {
      ...resourceAddress(location.href),
      ...(deviceName ? { deviceName } : {}),
      viewport: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
      ua: navigator.userAgent.slice(0, 300),
      phase,
      result,
      mounted: result === 'ready',
      durationMs: Math.max(0, Math.round(performance.now() - started)),
      completedResources,
      resources: resources.slice(),
      errors: errors.slice(),
    }
    let payload = JSON.stringify(report)
    // The gateway accepts 8 KiB; non-ASCII paths can use three bytes per character.
    while (new TextEncoder().encode(payload).length > 7000 && (report.resources.length || report.errors.length)) {
      if (report.resources.length) report.resources.shift()
      else report.errors.pop()
      payload = JSON.stringify(report)
    }
    void originalFetch('/rc/boot-report', {
      method: 'POST',
      keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: payload,
    }).catch(() => {
      /* diagnostics must never disturb the page */
    })
  }
  const scheduleReport = (delay: number): void => {
    if (reported >= 3) return
    clearTimeout(reportTimer)
    reportTimer = setTimeout(sendReport, delay)
  }

  const STORE_KEY = 'dsh-rc-boot-graph'
  /** The Host resolves `<package>/client` and its package onto one graph row. */
  const bare = (spec: string): string => (spec.endsWith('/client') ? spec.slice(0, -7) : spec)
  const addr = (value: string): string => {
    try {
      const url = new URL(value, location.href)
      url.searchParams.delete('rev')
      return url.href
    } catch {
      return value
    }
  }
  const rowAt = new Map<string, number>()
  const modulesByUrl = new Map<string, number[]>()
  const registered = new Set<number>()
  const early: string[] = []
  const inFlight: string[] = []
  const timers: Record<string, ReturnType<typeof setTimeout> | undefined> = {}
  let screen: ReturnType<typeof createBootScreen> | null = isNativeShell ? null : createBootScreen(language)

  let nativePayload: string | null = null
  let nativeSent: string | null = null
  const stopNativeFlush = (): void => {
    if ((result === 'ready' || result === 'failed') && (!nativePayload || nativeSent === nativePayload)) {
      window.removeEventListener('dsh-rc-native-ready', flushBufferedNative)
      window.removeEventListener('focus', flushBufferedNative)
    }
  }
  const flushNative = (): void => {
    if (!nativePayload || nativeSent === nativePayload) {
      stopNativeFlush()
      return
    }
    const bridge = getNativeBridge()
    if (!bridge || typeof bridge.reportBootState !== 'function') return
    try {
      const accepted = (bridge.reportBootState as (payload: string) => unknown)(nativePayload)
      if (accepted === false) return
      nativeSent = nativePayload
      stopNativeFlush()
    } catch {
      /* the native bridge may still be mounting; keep the latest state buffered */
    }
  }
  const emitNative = (
    stage: NativeBootStage,
    progress: number | null,
    label: string,
    done: number | null = null,
    total: number | null = null,
  ): void => {
    if (!isNativeShell) return
    nativePayload = JSON.stringify({
      stage,
      progress,
      label,
      ...(done !== null && total !== null ? { done, total } : {}),
    })
    flushNative()
  }
  const flushBufferedNative = (): void => {
    flushNative()
    if (result === 'ready' && reported < 3) scheduleReport(100)
    stopNativeFlush()
  }
  window.addEventListener('dsh-rc-native-ready', flushBufferedNative)
  window.addEventListener('focus', flushBufferedNative)

  const VERDICT: Record<string, string> = {
    same: say('插件清单未变化', 'Plugin list unchanged'),
    changed: say('插件清单有变化', 'Plugin list changed'),
    first: say('首次核对完成', 'Plugin list checked for the first time'),
    unavailable: say('已读取本次插件清单', 'Current plugin list loaded'),
    unknown: say('无法核对插件变化', 'Could not check plugin changes'),
  }

  let graph: Graph | null = null
  let graphReadyAt = -1
  let check: 'pending' | 'same' | 'changed' | 'first' | 'unavailable' | 'unknown' = 'pending'
  let counting: 'unknown' | 'watching' | 'absent' = 'unknown'
  let completed = false
  let recent: number[] = []
  let newest = -1
  let shownCheck = ''
  let holdingVerdict = false

  const node = (tag: string, cls: string, parent?: HTMLElement): HTMLElement => {
    const made = document.createElement(tag) as HTMLElement
    made.className = cls
    if (parent) parent.append(made)
    return made
  }

  /** Only a Host that took the page over leaves a baseline, so a broken boot is retried as broken. */
  const previousRevision = (() => {
    try {
      const store = window.localStorage
      return store ? store.getItem(STORE_KEY) : false
    } catch {
      return false
    }
  })()

  const remember = (): void => {
    try {
      if (graph) (window as unknown as { localStorage?: Storage }).localStorage?.setItem(STORE_KEY, graph.rev)
    } catch {
      /* a page without storage keeps no baseline */
    }
  }

  const countEntry = (id: string): void => {
    if (!graph) {
      if (early.length < 1000) early.push(id)
      return
    }
    const at = rowAt.get(bare(id))
    if (at === undefined || registered.has(at)) return
    registered.add(at)
    if (screen) recent.push(at)
    scheduleProgress()
  }

  const moduleName = (id: string): string =>
    ({
      '@deepseek-ai/dsh-client-connection': say('连接服务', 'Connection service'),
      '@deepseek-ai/dsh-client-ui-settings': say('界面设置', 'Settings'),
      '@deepseek-ai/dsh-client-ui-sidebar': say('会话侧栏', 'Conversation sidebar'),
      '@deepseek-ai/dsh-client-ui-theme': say('界面主题', 'Theme'),
    })[id] ??
    id
      .replace(/^@[^/]+\//, '')
      .replace(/^dsh-client-/, '')
      .replace(/-/g, ' ')

  const inFlightName = (): string => {
    if (!graph) return ''
    for (const url of inFlight)
      for (const at of modulesByUrl.get(url) ?? [])
        if (!registered.has(at)) return say('正在准备：', 'Preparing: ') + moduleName(graph.entries[at]!.id)
    return newest < 0 ? '' : say('刚完成：', 'Loaded: ') + moduleName(graph.entries[newest]!.id)
  }

  const adopt = (snapshot: Graph | null): void => {
    if (!snapshot || graph) return
    graph = snapshot
    graphReadyAt = performance.now()
    for (const [index, row] of snapshot.entries.entries()) {
      rowAt.set(bare(row.id), index)
      // Only the web progress screen displays a module name. Android needs counts alone.
      if (screen) modulesByUrl.set(addr(row.url), [index])
    }
    if (screen) {
      for (const batch of snapshot.batches) {
        const positions = batch.entries
          .map((id) => rowAt.get(bare(id)))
          .filter((index): index is number => index !== undefined)
        if (positions.length) modulesByUrl.set(addr(batch.url), positions)
      }
    }
    check =
      previousRevision === false
        ? 'unavailable'
        : previousRevision === null
          ? 'first'
          : previousRevision === snapshot.rev
            ? 'same'
            : 'changed'
    timing?.('graph_ready', { rev: snapshot.rev.slice(0, 64), total: snapshot.entries.length, check })
    for (const id of early.splice(0)) countEntry(id)
    paint()
  }

  const removeScreen = (): void => {
    for (const name in timers) clearTimeout(timers[name])
    screen?.remove()
    screen = null
    graph = null
    registered.clear()
    recent.length = 0
  }

  const paintNative = (): void => {
    const total = graph?.entries.length ?? 0
    const counted = counting === 'watching' && total > 0
    const done = registered.size
    const ratio = counted ? Math.max(0, Math.min(1, done / total)) : null
    const showCounts = counted && (done >= 3 || (graphReadyAt >= 0 && performance.now() - graphReadyAt >= 150))
    let stage: NativeBootStage = 'connecting'
    let label = say('正在连接电脑…', 'Connecting to computer…')
    let progress: number | null = null
    if (phase === 'failed') {
      stage = 'failed'
      label = failureSummary || say('插件加载失败，请重试', 'Plugins failed to load. Try again.')
    } else if (!graph) {
      // Until the Host publishes its plugin graph the page is still downloading/booting its shell.
      const shellSettled =
        document.readyState !== 'loading' || check === 'unknown' || check === 'unavailable' || phase === 'loading'
      if (shellSettled) {
        stage = 'updating'
        label = say('正在初始化插件…', 'Initializing plugins…')
        progress = 0
      } else {
        stage = 'downloading'
        label = say('正在下载界面…', 'Downloading interface…')
      }
    } else if (total === 0 || phase === 'initializing' || (counted && done >= total)) {
      stage = 'opening'
      label = say('正在接管工作区…', 'Taking over workspace…')
      progress = ratio ?? 1
    } else {
      stage = 'updating'
      label = say('正在初始化插件…', 'Initializing plugins…')
      progress = ratio ?? 0
    }
    emitNative(
      stage,
      progress,
      label,
      stage === 'updating' && showCounts ? done : null,
      stage === 'updating' && showCounts ? total : null,
    )
  }

  const paint = (): void => {
    clearTimeout(timers.progress)
    timers.progress = undefined
    if (isNativeShell) {
      paintNative()
      return
    }
    if (!screen) return
    if (recent.length) {
      newest = Math.min(...recent)
      recent = []
    }
    const total = graph?.entries.length ?? 0
    const counted = counting === 'watching' && total > 0
    const done = registered.size
    const settled = check !== 'pending'
    const holding = settled && (shownCheck !== check || holdingVerdict)
    const moduleCount = total
      ? say(`共 ${total} 个模块`, `${total} modules`)
      : say('无需加载模块', 'No modules to load')
    const verdict = VERDICT[check] ?? VERDICT.unknown!
    let stage = ''
    let count = ''
    let detail = ''
    if (completed) {
      stage = say('✓ 启动完成', '✓ Startup complete')
      detail = say('工作区已就绪', 'Workspace ready')
    } else if (phase === 'loading' || phase === 'initializing') {
      stage =
        phase === 'loading' ? say('正在加载模块', 'Loading modules') : say('正在初始化插件', 'Initializing plugins')
      if (counted) count = say(`${done} / ${total} 个模块`, `${done} / ${total} modules`)
      else if (graph) count = moduleCount
      if (!settled) detail = say('正在检查插件变化…', 'Checking for plugin changes…')
      else if (holding) detail = verdict
      else if (phase === 'loading') detail = inFlightName()
      else detail = say('正在接管工作区…', 'Opening the workspace…')
    } else if (!settled) {
      stage = say('正在检查插件变化…', 'Checking for plugin changes…')
      detail = say('正在读取插件清单…', 'Reading the plugin list…')
      if (graph) count = moduleCount
    } else {
      stage = verdict
      if (graph) count = moduleCount
    }
    const announcement = !completed && holding && verdict !== stage ? verdict + say('。', '. ') + stage : stage
    screen.paint({
      stage,
      count,
      detail,
      complete: completed,
      announcement,
      progress:
        completed || (graph && !total)
          ? null
          : counted && (phase === 'loading' || phase === 'initializing')
            ? done / total
            : 'pending',
    })
    if (settled && shownCheck !== check) {
      shownCheck = check
      holdingVerdict = true
      clearTimeout(timers.verdict)
      const shown = check
      const displayed = () => {
        if (!screen || check !== shown) return
        timers.verdict = setTimeout(() => {
          holdingVerdict = false
          if (result === 'ready') showComplete()
          else paint()
        }, 320)
      }
      // A busy parser may not paint between setting the text and mounting the workspace.
      window.requestAnimationFrame(() => window.requestAnimationFrame(displayed))
    }
  }

  const scheduleProgress = (): void => {
    if ((!screen && !isNativeShell) || timers.progress !== undefined) return
    timers.progress = setTimeout(paint, 80)
  }

  const loader = createLoaderObserver(adopt, countEntry, (mode) => {
    counting = mode
    scheduleProgress()
  })

  const showComplete = (): void => {
    if (completed || !screen) return
    completed = true
    const { fadeMs } = screen
    paint()
    timers.hold = setTimeout(() => {
      screen?.fade()
      timers.fade = setTimeout(removeScreen, fadeMs)
    }, 120)
  }

  const finishReady = (): void => {
    if (result === 'ready') return
    phase = 'ready'
    result = 'ready'
    const { route, durationMs } = connection.getSnapshot()
    timing?.('ready', {
      check,
      ...(route && { route }),
      ...(durationMs !== undefined && { connectionMs: durationMs }),
    })
    remember()
    finishTracking()
    if (isNativeShell) {
      removeScreen()
      emitNative('ready', 1, say('已就绪', 'Ready'))
      observeComposer()
      return
    }
    if (previousRevision || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      removeScreen()
      return
    }
    screen?.hideControls()
    if (check === 'pending') {
      check = 'unknown'
      paint()
    }
    if (!holdingVerdict) showComplete()
  }

  const finishFailed = (boot: HTMLElement): void => {
    if (result === 'failed') return
    phase = 'failed'
    result = 'failed'
    timing?.('failed', { reason: 'official-startup-failure' })
    recordError('official-startup-failure')
    finishTracking()
    if (isNativeShell) {
      // Only display the short reason on this device. The diagnostic report keeps the category alone.
      const reason = (boot.textContent ?? '')
        .split(/Failed to load plugins|插件加载失败/i)[1]
        ?.replace(/https?:\/\/\S+|bearer\s+\S+|\S{48,}|\S*[?#=]\S*/gi, '…')
        .replace(/^[:：\s]+/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 84)
      if (reason) failureSummary = say('插件加载失败 · ', 'Plugin load failed · ') + reason
      paint()
      removeScreen()
      return
    }
    removeScreen()
    let status = boot.querySelector<HTMLElement>('[data-dsh-rc-boot-status]')
    if (!status) {
      status = node('div', '', (boot.firstElementChild ?? boot) as HTMLElement)
      status.dataset.dshRcBootStatus = ''
      status.style.cssText = 'margin:12px auto 0;text-align:center;opacity:.8'
      status.textContent = say('启动失败，请查看上方错误。', 'Startup failed. See the error above.')
    }
    status.setAttribute('role', 'alert')
    status.setAttribute('lang', say('zh-CN', 'en'))
    const retry = node('button', '', status) as HTMLButtonElement
    retry.textContent = say('重新加载', 'Reload')
    retry.style.cssText =
      'margin:12px auto 0;padding:8px 16px;border:1px solid currentColor;border-radius:999px;background:none;color:inherit'
    retry.onclick = () => {
      retry.disabled = true
      location.reload()
    }
  }

  const updateBoot = (): void => {
    if (result === 'ready' || result === 'failed') return
    screen?.mount()
    loader.watch(globals.__ModuleLoader__)
    if (!graph) adopt(readGraph(globals.__DSH_BOOT__))
    const root = document.getElementById('root')
    const boot = root?.querySelector<HTMLElement>(':scope > [data-dsh-boot]')
    if (!boot) {
      // The renderer replaces its boot DOM after the first React layout effect.
      if (observedBoot && root?.childElementCount) {
        timing?.('react_first_frame')
        finishReady()
      } else scheduleProgress()
      return
    }
    observedBoot = true
    result = 'pending'
    const failed =
      !boot.querySelector('[data-dsh-boot-spinner]') &&
      /Failed to load plugins|插件加载失败/.test(boot.textContent ?? '')
    if (failed) {
      finishFailed(boot)
      return
    }
    // Real registrations outrank transport counts: 'initializing' means every graph row arrived.
    const total = graph?.entries.length ?? 0
    phase = inFlight.length
      ? 'loading'
      : counting === 'watching' && total
        ? registered.size >= total
          ? 'initializing'
          : 'loading'
        : completedResources
          ? 'initializing'
          : 'checking'
    scheduleProgress()
  }

  paint()
  // A Host that never publishes a graph leaves nothing to compare, and the reader must be told.
  timers.check = setTimeout(() => {
    if (check === 'pending') {
      check = 'unknown'
      paint()
    }
  }, 3000)
  const observer = new MutationObserver(updateBoot)
  observer.observe(document.documentElement, { childList: true, subtree: true })

  const previousLoad = transport.loadBundle
  const loadScript = (url: string) =>
    new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.async = true
      script.src = url
      script.addEventListener(
        'load',
        () => {
          script.remove()
          resolve()
        },
        { once: true },
      )
      script.addEventListener(
        'error',
        () => {
          script.remove()
          reject(new Error('client-modules: bundle script failed to load'))
        },
        { once: true },
      )
      document.head.append(script)
    })
  const load: (url: string) => Promise<void> =
    typeof previousLoad === 'function' ? previousLoad.bind(transport) : loadScript
  const trackBundle = async (url: string): Promise<void> => {
    // DSH can hold this function for the entire lifetime of its script realm.
    if (result === 'ready' || result === 'failed') return load(url)
    const began = performance.now()
    const key = screen ? addr(url) : url
    inFlight.push(key)
    updateBoot()
    let outcome: 'loaded' | 'error' = 'error'
    try {
      await load(url)
      outcome = 'loaded'
      completedResources++
    } finally {
      const arrived = inFlight.indexOf(key)
      if (arrived >= 0) inFlight.splice(arrived, 1)
      resources.push({
        ...resourceAddress(url),
        result: outcome,
        durationMs: Math.max(0, Math.round(performance.now() - began)),
      })
      if (resources.length > 8) resources.shift()
      updateBoot()
    }
  }
  transport.loadBundle = trackBundle

  const tracking = new AbortController()
  function finishTracking() {
    observer.disconnect()
    loader.disconnect()
    tracking.abort()
    if (transport.loadBundle === trackBundle) {
      if (previousLoad === undefined) delete transport.loadBundle
      else transport.loadBundle = previousLoad
    }
    rowAt.clear()
    modulesByUrl.clear()
    early.length = 0
    stopNativeFlush()
    scheduleReport(100)
  }

  window.addEventListener(
    'error',
    (event) => {
      const failure = event as ErrorEvent
      if (
        failure.message === 'ResizeObserver loop completed with undelivered notifications.' ||
        failure.message === 'ResizeObserver loop limit exceeded'
      )
        return
      const target = event.target as (HTMLScriptElement & HTMLLinkElement & HTMLImageElement) | null
      if (target?.tagName && ['SCRIPT', 'LINK', 'IMG'].includes(target.tagName)) {
        const address = resourceAddress(target.src || target.href || '')
        recordError(
          `resource-event:${target.tagName.toLowerCase()}:${address.path}${address.rev ? `@${address.rev}` : ''}`,
        )
      } else if (failure.message)
        recordError(`javascript-error:${resourceAddress(failure.filename || '').path}:${failure.lineno || 0}`)
    },
    { capture: true, signal: tracking.signal },
  )
  window.addEventListener('unhandledrejection', () => recordError('unhandled-rejection'), { signal: tracking.signal })

  let wsConnectedReported = false
  let wasConnected = false
  let checkComposer: (() => void) | undefined
  const reportConnection = (): void => {
    const snapshot = connection.getSnapshot()
    if (snapshot.phase !== 'connected') {
      wasConnected = false
      return
    }
    if (wasConnected) return
    wasConnected = true
    timing?.(wsConnectedReported ? 'ws_reconnected' : 'ws_connected', {
      ...(typeof snapshot.route === 'string' ? { route: snapshot.route } : {}),
      ...(typeof snapshot.durationMs === 'number' ? { connectionMs: snapshot.durationMs } : {}),
    })
    wsConnectedReported = true
    checkComposer?.()
  }
  connection.subscribe(reportConnection)
  reportConnection()

  // Before the first React frame there is no usable editor. Keep this observer
  // out of the parser and plugin loading path.
  function observeComposer() {
    let editable = false
    checkComposer = () => {
      const input = document.querySelector<HTMLElement>(hostDom.seatedInput)
      if (!input || input.matches(hostDom.disabled) || input.closest(hostDom.hidden) || !input.getClientRects().length)
        return
      if (!editable) timing?.('composer_editable')
      editable = true
      if (!wasConnected) return
      timing?.('composer_connected')
      stop()
    }
    const observer = new MutationObserver(checkComposer)
    const stop = () => {
      observer.disconnect()
      checkComposer = undefined
      clearTimeout(timer)
    }
    const timer = setTimeout(stop, 60_000)
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'contenteditable', 'hidden', 'inert', 'aria-hidden'],
    })
    checkComposer()
  }

  const refreshNativeStage = (): void => updateBoot()
  if (isNativeShell) {
    document.addEventListener('DOMContentLoaded', refreshNativeStage, { once: true })
    window.addEventListener('load', refreshNativeStage, { once: true })
  }

  updateBoot()
  scheduleReport(8000)
}
