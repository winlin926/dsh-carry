import type {
  HostDirectoryCreateResult,
  HostDirectoryListing,
  HostDirectoryQuickLink,
} from '../shared/manage-contract.js'
import { DIRECTORY_PICKER_CSS } from './directory-picker-style.js'
import type { SayFn } from './types.js'

const PICKER_DIALOG_ID = 'dsh-rc-dir-picker'
const PICKER_STYLE_ID = 'dsh-rc-dir-picker-style'
const MANAGE_ENDPOINT = '/api/dsh-remote-connect/manage'
const SLOW_LOADING_MS = 250

const SVG_NS = 'http://www.w3.org/2000/svg'

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

export interface DirectoryPickerOptions {
  globals: Record<string, any>
  routedFetch: FetchLike
  language: 'zh' | 'en'
  say: SayFn
}

function makeSvg(size: number, paths: string[], strokeWidth = 1.85): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', String(strokeWidth))
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}

const ICONS = {
  folder: (size = 17) =>
    makeSvg(size, [
      'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    ]),
  folderPlus: (size = 18) =>
    makeSvg(size, [
      'M12 10v6M9 13h6',
      'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    ]),
  close: (size = 18) => makeSvg(size, ['M18 6 6 18M6 6l12 12'], 2),
  up: (size = 16) => makeSvg(size, ['m18 15-6-6-6 6'], 2),
  pencil: (size = 15) => makeSvg(size, ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'], 1.9),
  arrowRight: (size = 16) => makeSvg(size, ['M5 12h14M13 5l7 7-7 7'], 2),
  chevronRight: (size = 15) => makeSvg(size, ['m9 18 6-6-6-6'], 2),
  home: (size = 12) => makeSvg(size, ['m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'], 2),
  drive: (size = 12) =>
    makeSvg(size, ['M4 8h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z', 'M6.5 12h.01'], 2),
  eye: (size = 13) =>
    makeSvg(size, ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'], 2),
}

function ensureStyle(): void {
  if (document.getElementById(PICKER_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = PICKER_STYLE_ID
  style.textContent = DIRECTORY_PICKER_CSS
  ;(document.head ?? document.documentElement).append(style)
}

function extractApiError(payload: unknown, language: 'zh' | 'en', fallback: string): string {
  if (payload && typeof payload === 'object') {
    const record = payload as { error?: unknown; localized?: { zh?: unknown; en?: unknown } }
    const localized = record.localized?.[language]
    if (typeof localized === 'string' && localized.trim()) return localized
    if (typeof record.error === 'string' && record.error.trim()) return record.error
  }
  return fallback
}

function samePath(a: string, b: string, separator: '\\' | '/'): boolean {
  return separator === '\\' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function quickLinkLabel(kind: HostDirectoryQuickLink['kind'], say: SayFn): string {
  switch (kind) {
    case 'home':
      return say('主目录', 'Home')
    case 'desktop':
      return say('桌面', 'Desktop')
    case 'documents':
      return say('文档', 'Documents')
    case 'root':
      return '/'
  }
}

export function openRemoteDirectoryPicker(
  options: Pick<DirectoryPickerOptions, 'routedFetch' | 'language' | 'say'>,
): Promise<string | null> {
  const { routedFetch, language, say } = options
  ensureStyle()

  const existing = document.getElementById(PICKER_DIALOG_ID)
  if (existing) existing.remove()

  return new Promise<string | null>((resolvePicker) => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const canUseModalDialog =
      typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal === 'function'

    const dialog = document.createElement(canUseModalDialog ? 'dialog' : 'div') as HTMLDialogElement & HTMLDivElement
    dialog.id = PICKER_DIALOG_ID
    dialog.setAttribute('aria-modal', 'true')
    dialog.setAttribute('aria-labelledby', 'dsh-rc-dp-title')
    if (!canUseModalDialog) {
      dialog.setAttribute('role', 'dialog')
      dialog.dataset.fallback = 'true'
    }

    const card = document.createElement('section')
    card.className = 'dsh-rc-dp-card'
    card.tabIndex = -1

    const grabber = document.createElement('div')
    grabber.className = 'dsh-rc-dp-grabber'
    grabber.setAttribute('aria-hidden', 'true')

    // Header
    const header = document.createElement('header')
    header.className = 'dsh-rc-dp-head'
    const title = document.createElement('h2')
    title.id = 'dsh-rc-dp-title'
    title.className = 'dsh-rc-dp-title'
    title.textContent = say('选择工作区目录', 'Choose Workspace Folder')

    const headOps = document.createElement('div')
    headOps.className = 'dsh-rc-dp-head-ops'

    const newFolderBtn = document.createElement('button')
    newFolderBtn.type = 'button'
    newFolderBtn.className = 'dsh-rc-dp-icon-btn'
    newFolderBtn.dataset.action = 'new-folder'
    newFolderBtn.setAttribute('aria-label', say('新建文件夹', 'New folder'))
    newFolderBtn.setAttribute('aria-expanded', 'false')
    newFolderBtn.title = say('新建文件夹', 'New folder')
    newFolderBtn.append(ICONS.folderPlus(19))

    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'dsh-rc-dp-icon-btn'
    closeBtn.dataset.action = 'close'
    closeBtn.setAttribute('aria-label', say('关闭', 'Close'))
    closeBtn.title = say('关闭', 'Close')
    closeBtn.append(ICONS.close(18))

    headOps.append(newFolderBtn, closeBtn)
    header.append(title, headOps)

    // Navigation block
    const nav = document.createElement('div')
    nav.className = 'dsh-rc-dp-nav'

    const pathbar = document.createElement('div')
    pathbar.className = 'dsh-rc-dp-pathbar'

    const upBtn = document.createElement('button')
    upBtn.type = 'button'
    upBtn.className = 'dsh-rc-dp-icon-btn'
    upBtn.dataset.action = 'up'
    upBtn.disabled = true
    upBtn.setAttribute('aria-label', say('返回上一级', 'Up one level'))
    upBtn.title = say('返回上一级', 'Up one level')
    upBtn.append(ICONS.up(16))

    const crumbsEl = document.createElement('div')
    crumbsEl.className = 'dsh-rc-dp-crumbs'
    crumbsEl.setAttribute('aria-label', say('路径导航', 'Path breadcrumb'))

    const pathForm = document.createElement('form')
    pathForm.className = 'dsh-rc-dp-path-form'
    pathForm.hidden = true

    const pathInput = document.createElement('input')
    pathInput.type = 'text'
    pathInput.className = 'dsh-rc-dp-path-input'
    pathInput.spellcheck = false
    pathInput.autocomplete = 'off'
    pathInput.setAttribute('aria-label', say('绝对路径', 'Absolute path'))
    pathInput.placeholder = say('输入完整路径并回车', 'Enter full path and press Enter')
    pathForm.append(pathInput)

    const editPathBtn = document.createElement('button')
    editPathBtn.type = 'button'
    editPathBtn.className = 'dsh-rc-dp-icon-btn'
    editPathBtn.dataset.action = 'edit-path'
    editPathBtn.setAttribute('aria-label', say('输入绝对路径', 'Type absolute path'))
    editPathBtn.title = say('输入绝对路径', 'Type absolute path')
    editPathBtn.append(ICONS.pencil(15))

    pathbar.append(upBtn, crumbsEl, pathForm, editPathBtn)

    const pathErrorEl = document.createElement('div')
    pathErrorEl.className = 'dsh-rc-dp-inline-err'
    pathErrorEl.setAttribute('role', 'alert')
    pathErrorEl.hidden = true

    const toolbar = document.createElement('div')
    toolbar.className = 'dsh-rc-dp-toolbar'

    const quickStrip = document.createElement('div')
    quickStrip.className = 'dsh-rc-dp-quick'

    const hiddenBtn = document.createElement('button')
    hiddenBtn.type = 'button'
    hiddenBtn.className = 'dsh-rc-dp-pill dsh-rc-dp-hidden-btn'
    hiddenBtn.dataset.action = 'toggle-hidden'
    hiddenBtn.setAttribute('aria-pressed', 'false')
    hiddenBtn.append(ICONS.eye(13), document.createTextNode(say('隐藏项', 'Hidden')))

    toolbar.append(quickStrip, hiddenBtn)
    nav.append(pathbar, pathErrorEl, toolbar)

    const divider = document.createElement('div')
    divider.className = 'dsh-rc-dp-divider'

    // Inline create folder bar
    const createWrap = document.createElement('div')
    createWrap.className = 'dsh-rc-dp-create-wrap'
    createWrap.hidden = true

    const createForm = document.createElement('form')
    createForm.className = 'dsh-rc-dp-create-form'

    const createGlyph = document.createElement('span')
    createGlyph.className = 'dsh-rc-dp-create-glyph'
    createGlyph.append(ICONS.folderPlus(16))

    const createInput = document.createElement('input')
    createInput.type = 'text'
    createInput.className = 'dsh-rc-dp-create-input'
    createInput.autocomplete = 'off'
    createInput.placeholder = say('输入新文件夹名称', 'New folder name')
    createInput.setAttribute('aria-label', say('新文件夹名称', 'New folder name'))

    const createCancelBtn = document.createElement('button')
    createCancelBtn.type = 'button'
    createCancelBtn.className = 'dsh-rc-dp-create-cancel'
    createCancelBtn.textContent = say('取消', 'Cancel')

    const createSubmitBtn = document.createElement('button')
    createSubmitBtn.type = 'submit'
    createSubmitBtn.className = 'dsh-rc-dp-create-submit'
    createSubmitBtn.textContent = say('创建', 'Create')

    createForm.append(createGlyph, createInput, createCancelBtn, createSubmitBtn)

    const createErrorEl = document.createElement('div')
    createErrorEl.className = 'dsh-rc-dp-create-err'
    createErrorEl.setAttribute('role', 'alert')
    createErrorEl.hidden = true

    createWrap.append(createForm, createErrorEl)

    // Scrollable list area
    const body = document.createElement('div')
    body.className = 'dsh-rc-dp-body'

    const loadingPill = document.createElement('div')
    loadingPill.className = 'dsh-rc-dp-loading-pill'
    loadingPill.setAttribute('role', 'status')
    loadingPill.textContent = say('正在读取目录…', 'Loading folder…')
    loadingPill.hidden = true

    const listEl = document.createElement('div')
    listEl.className = 'dsh-rc-dp-list'
    listEl.setAttribute('role', 'list')

    body.append(loadingPill, listEl)

    // Sticky footer
    const footer = document.createElement('footer')
    footer.className = 'dsh-rc-dp-footer'

    const targetRow = document.createElement('div')
    targetRow.className = 'dsh-rc-dp-target'
    const targetLabel = document.createElement('span')
    targetLabel.className = 'dsh-rc-dp-target-label'
    targetLabel.textContent = say('将添加', 'Target')
    const targetPathEl = document.createElement('span')
    targetPathEl.className = 'dsh-rc-dp-target-path'
    targetPathEl.textContent = '…'
    targetRow.append(ICONS.folder(14), targetLabel, targetPathEl)

    const actions = document.createElement('div')
    actions.className = 'dsh-rc-dp-actions'

    const cancelBtn = document.createElement('button')
    cancelBtn.type = 'button'
    cancelBtn.className = 'dsh-rc-dp-cancel'
    cancelBtn.dataset.action = 'cancel'
    cancelBtn.textContent = say('取消', 'Cancel')

    const selectBtn = document.createElement('button')
    selectBtn.type = 'button'
    selectBtn.className = 'dsh-rc-dp-select'
    selectBtn.dataset.action = 'select'
    selectBtn.disabled = true
    selectBtn.textContent = say('选择此目录', 'Select This Folder')

    actions.append(cancelBtn, selectBtn)
    footer.append(targetRow, actions)

    const toastEl = document.createElement('div')
    toastEl.className = 'dsh-rc-dp-toast'
    toastEl.setAttribute('role', 'status')

    card.append(grabber, header, nav, divider, createWrap, body, footer, toastEl)
    dialog.append(card)

    // State
    let settled = false
    let listing: HostDirectoryListing | null = null
    let showHidden = false
    let editingPath = false
    let creatingFolder = false
    let createBusy = false
    let composing = false
    let requestSeq = 0
    let activeAbort: AbortController | null = null
    let slowTimer: ReturnType<typeof setTimeout> | undefined
    let toastTimer: ReturnType<typeof setTimeout> | undefined

    const showToast = (msg: string) => {
      toastEl.textContent = msg
      toastEl.dataset.open = 'true'
      clearTimeout(toastTimer)
      toastTimer = setTimeout(() => {
        delete toastEl.dataset.open
      }, 2000)
    }

    const setPathError = (msg: string | null) => {
      if (msg) {
        pathErrorEl.textContent = msg
        pathErrorEl.hidden = false
      } else {
        pathErrorEl.textContent = ''
        pathErrorEl.hidden = true
      }
    }

    const setCreateError = (msg: string | null) => {
      if (msg) {
        createErrorEl.textContent = msg
        createErrorEl.hidden = false
      } else {
        createErrorEl.textContent = ''
        createErrorEl.hidden = true
      }
    }

    const closePathEditor = () => {
      editingPath = false
      delete pathbar.dataset.editing
      crumbsEl.hidden = false
      pathForm.hidden = true
      editPathBtn.replaceChildren(ICONS.pencil(15))
      editPathBtn.setAttribute('aria-label', say('输入绝对路径', 'Type absolute path'))
      editPathBtn.title = say('输入绝对路径', 'Type absolute path')
      setPathError(null)
    }

    const openPathEditor = () => {
      if (!listing) return
      editingPath = true
      pathbar.dataset.editing = 'true'
      crumbsEl.hidden = true
      pathForm.hidden = false
      editPathBtn.replaceChildren(ICONS.arrowRight(16))
      editPathBtn.setAttribute('aria-label', say('前往路径', 'Go to path'))
      editPathBtn.title = say('前往路径', 'Go to path')
      setPathError(null)
      pathInput.value = listing.path
      pathInput.focus()
      pathInput.select?.()
    }

    const closeCreateBar = () => {
      creatingFolder = false
      createWrap.hidden = true
      newFolderBtn.setAttribute('aria-expanded', 'false')
      setCreateError(null)
    }

    const openCreateBar = () => {
      if (!listing) return
      if (editingPath) closePathEditor()
      creatingFolder = true
      createWrap.hidden = false
      newFolderBtn.setAttribute('aria-expanded', 'true')
      setCreateError(null)
      createInput.value = ''
      createInput.focus()
    }

    const renderList = () => {
      listEl.replaceChildren()
      if (!listing) return

      const visibleEntries = listing.entries.filter((entry) => showHidden || !entry.hidden)

      if (visibleEntries.length === 0) {
        const empty = document.createElement('div')
        empty.className = 'dsh-rc-dp-state'
        const glyph = document.createElement('div')
        glyph.className = 'dsh-rc-dp-state-glyph'
        glyph.append(ICONS.folder(22))
        const emptyTitle = document.createElement('div')
        emptyTitle.className = 'dsh-rc-dp-state-title'
        emptyTitle.textContent = say('此目录下没有子文件夹', 'No subfolders here')
        const emptyDesc = document.createElement('div')
        emptyDesc.className = 'dsh-rc-dp-state-desc'
        emptyDesc.textContent = say(
          '可直接点击下方选择当前目录，或在此新建文件夹。',
          'Select this folder below, or create a new subfolder here.',
        )
        const emptyActions = document.createElement('div')
        emptyActions.className = 'dsh-rc-dp-state-actions'
        const makeBtn = document.createElement('button')
        makeBtn.type = 'button'
        makeBtn.className = 'dsh-rc-dp-state-btn'
        makeBtn.textContent = say('在此新建文件夹', 'New folder here')
        makeBtn.onclick = () => openCreateBar()
        emptyActions.append(makeBtn)
        empty.append(glyph, emptyTitle, emptyDesc, emptyActions)
        listEl.append(empty)
        return
      }

      for (const entry of visibleEntries) {
        const seat = document.createElement('div')
        seat.setAttribute('role', 'listitem')

        const row = document.createElement('button')
        row.type = 'button'
        row.className = 'dsh-rc-dp-row'
        if (entry.hidden) row.dataset.hiddenEntry = 'true'

        const iconWrap = document.createElement('span')
        iconWrap.className = 'dsh-rc-dp-row-icon'
        iconWrap.append(ICONS.folder(17))

        const nameSpan = document.createElement('span')
        nameSpan.className = 'dsh-rc-dp-row-name'
        nameSpan.textContent = entry.name

        const chevron = ICONS.chevronRight(15)
        chevron.setAttribute('class', 'dsh-rc-dp-row-chevron')

        row.append(iconWrap, nameSpan, chevron)
        row.onclick = () => void loadDirectory(entry.path)
        seat.append(row)
        listEl.append(seat)
      }

      if (listing.truncated) {
        const note = document.createElement('div')
        note.className = 'dsh-rc-dp-truncated'
        note.textContent = say(
          '目录项较多，仅展示前 1000 个子文件夹；可直接输入完整路径跳转。',
          'Showing the first 1,000 subfolders. Type a full path above to jump directly.',
        )
        listEl.append(note)
      }
    }

    const renderListing = () => {
      if (!listing) return
      const current = listing

      upBtn.disabled = current.parentPath === null
      newFolderBtn.disabled = false
      selectBtn.disabled = false

      // Breadcrumbs
      crumbsEl.replaceChildren()
      current.crumbs.forEach((crumb, index) => {
        if (index > 0) {
          const sep = document.createElement('span')
          sep.className = 'dsh-rc-dp-crumb-sep'
          sep.setAttribute('aria-hidden', 'true')
          sep.textContent = '›'
          crumbsEl.append(sep)
        }
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'dsh-rc-dp-crumb'
        btn.textContent = crumb.name
        if (index === current.crumbs.length - 1) btn.setAttribute('aria-current', 'location')
        btn.onclick = () => void loadDirectory(crumb.path)
        crumbsEl.append(btn)
      })
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          crumbsEl.scrollLeft = crumbsEl.scrollWidth
        })
      }

      // Quick links & Windows drives
      quickStrip.replaceChildren()
      let quickMatched = false
      for (const link of current.quickLinks) {
        const active = samePath(current.path, link.path, current.separator)
        if (active) quickMatched = true
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'dsh-rc-dp-pill'
        if (active) btn.dataset.active = 'true'
        if (link.kind === 'home') btn.append(ICONS.home(12))
        btn.append(document.createTextNode(quickLinkLabel(link.kind, say)))
        btn.onclick = () => void loadDirectory(link.path)
        quickStrip.append(btn)
      }

      if (current.drives.length > 0) {
        const vdiv = document.createElement('span')
        vdiv.className = 'dsh-rc-dp-vdiv'
        vdiv.setAttribute('aria-hidden', 'true')
        quickStrip.append(vdiv)

        const currentDrivePrefix = current.path.slice(0, 3).toUpperCase()
        for (const drive of current.drives) {
          const active = !quickMatched && drive.path.toUpperCase() === currentDrivePrefix
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'dsh-rc-dp-pill'
          btn.dataset.drive = drive.label
          if (active) btn.dataset.active = 'true'
          btn.append(ICONS.drive(12), document.createTextNode(drive.label))
          btn.onclick = () => void loadDirectory(drive.path)
          quickStrip.append(btn)
        }
      }

      targetPathEl.textContent = current.path
      targetPathEl.title = current.path
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          quickStrip.querySelector('[data-active="true"]')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' })
        })
      }
      renderList()
    }

    const renderFatalState = (message: string, retryPath?: string) => {
      listEl.replaceChildren()
      const stateBox = document.createElement('div')
      stateBox.className = 'dsh-rc-dp-state'
      const titleEl = document.createElement('div')
      titleEl.className = 'dsh-rc-dp-state-title'
      titleEl.textContent = say('无法加载电脑目录', 'Could not load folders')
      const descEl = document.createElement('div')
      descEl.className = 'dsh-rc-dp-state-desc'
      descEl.textContent = message
      const ops = document.createElement('div')
      ops.className = 'dsh-rc-dp-state-actions'
      const retryBtn = document.createElement('button')
      retryBtn.type = 'button'
      retryBtn.className = 'dsh-rc-dp-state-btn'
      retryBtn.textContent = say('重试', 'Retry')
      retryBtn.onclick = () => void loadDirectory(retryPath)
      ops.append(retryBtn)
      if (retryPath) {
        const homeBtn = document.createElement('button')
        homeBtn.type = 'button'
        homeBtn.className = 'dsh-rc-dp-state-btn'
        homeBtn.textContent = say('返回主目录', 'Go to Home')
        homeBtn.onclick = () => void loadDirectory(undefined)
        ops.append(homeBtn)
      }
      stateBox.append(titleEl, descEl, ops)
      listEl.append(stateBox)
    }

    const loadDirectory = async (path?: string, fromPathEditor = false) => {
      activeAbort?.abort()
      const controller = new AbortController()
      activeAbort = controller
      const seq = ++requestSeq

      clearTimeout(slowTimer)
      loadingPill.hidden = true
      slowTimer = setTimeout(() => {
        if (seq === requestSeq && !settled) loadingPill.hidden = false
      }, SLOW_LOADING_MS)

      try {
        const response = await routedFetch(MANAGE_ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(path ? { action: 'listHostDirectories', path } : { action: 'listHostDirectories' }),
          signal: controller.signal,
        })
        const payload = await response.json().catch(() => null)
        if (seq !== requestSeq || settled) return
        if (!response.ok || !payload || typeof payload !== 'object' || typeof payload.path !== 'string') {
          const message = extractApiError(
            payload,
            language,
            say('无法读取该目录，请检查与电脑的连接。', 'Could not read folder. Check connection to computer.'),
          )
          if (listing) {
            setPathError(message)
          } else {
            renderFatalState(message, path)
          }
          return
        }
        listing = payload as HostDirectoryListing
        if (editingPath || fromPathEditor) closePathEditor()
        else setPathError(null)
        closeCreateBar()
        renderListing()
        body.scrollTop = 0
      } catch (error) {
        if (seq !== requestSeq || settled || controller.signal.aborted) return
        const message =
          error instanceof Error && error.message
            ? say('连接电脑失败，请稍后重试。', 'Could not reach the computer. Try again.')
            : say('无法加载目录。', 'Could not load folders.')
        if (listing) setPathError(message)
        else renderFatalState(message, path)
      } finally {
        if (seq === requestSeq) {
          clearTimeout(slowTimer)
          loadingPill.hidden = true
        }
      }
    }

    const submitCreateFolder = async () => {
      if (!listing || createBusy) return
      const name = createInput.value.trim()
      if (!name) {
        setCreateError(say('请输入文件夹名称。', 'Enter a folder name.'))
        createInput.focus()
        return
      }
      if (name === '.' || name === '..' || /[/\\]/.test(name)) {
        setCreateError(say('文件夹名称不能包含路径分隔符。', 'Folder name cannot contain path separators.'))
        createInput.focus()
        return
      }
      createBusy = true
      createSubmitBtn.disabled = true
      setCreateError(null)
      try {
        const response = await routedFetch(MANAGE_ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'createHostDirectory', path: listing.path, name }),
        })
        const payload = await response.json().catch(() => null)
        if (settled) return
        if (!response.ok || !payload || typeof payload !== 'object' || typeof payload.path !== 'string') {
          setCreateError(
            extractApiError(payload, language, say('创建文件夹失败，请重试。', 'Could not create folder.')),
          )
          createInput.focus()
          return
        }
        const created = payload as HostDirectoryCreateResult
        closeCreateBar()
        await loadDirectory(created.path)
        showToast(say(`已创建「${created.name}」`, `Created "${created.name}"`))
      } catch {
        if (!settled) setCreateError(say('连接电脑失败，请稍后重试。', 'Could not reach the computer.'))
      } finally {
        createBusy = false
        createSubmitBtn.disabled = false
      }
    }

    const viewport = window.visualViewport
    const fitViewport = () => {
      const height = viewport?.height ?? window.innerHeight
      const bottom = Math.max(0, window.innerHeight - height - (viewport?.offsetTop ?? 0))
      dialog.style.setProperty('--dp-visible', height + 'px')
      dialog.style.setProperty('--dp-bottom', bottom + 'px')
      dialog.toggleAttribute('data-compact', height < 480)
    }
    const finish = (value: string | null) => {
      if (settled) return
      settled = true
      activeAbort?.abort()
      clearTimeout(slowTimer)
      clearTimeout(toastTimer)
      document.removeEventListener('keydown', onFallbackEscape, true)
      viewport?.removeEventListener('resize', fitViewport)
      viewport?.removeEventListener('scroll', fitViewport)
      window.removeEventListener('resize', fitViewport)
      try {
        if (canUseModalDialog && dialog.open) dialog.close()
      } catch {
        /* ignore close errors */
      }
      dialog.remove()
      if (previousFocus?.isConnected) {
        try {
          previousFocus.focus()
        } catch {
          /* ignore focus restore errors */
        }
      }
      resolvePicker(value)
    }

    const handleEscape = (event: KeyboardEvent): boolean => {
      if (event.key !== 'Escape') return false
      if (editingPath) {
        event.preventDefault()
        event.stopPropagation()
        closePathEditor()
        editPathBtn.focus()
        return true
      }
      if (creatingFolder) {
        event.preventDefault()
        event.stopPropagation()
        closeCreateBar()
        newFolderBtn.focus()
        return true
      }
      return false
    }

    const onFallbackEscape = (event: KeyboardEvent) => {
      if (canUseModalDialog) return
      if (handleEscape(event)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        finish(null)
      }
    }

    // Wire events
    for (const input of [pathInput, createInput]) {
      input.addEventListener('compositionstart', () => {
        composing = true
      })
      input.addEventListener('compositionend', () => {
        composing = false
      })
    }

    dialog.addEventListener('keydown', (event) => {
      handleEscape(event)
    })

    dialog.addEventListener('cancel', (event) => {
      if (editingPath || creatingFolder) {
        event.preventDefault()
        if (editingPath) closePathEditor()
        else closeCreateBar()
        return
      }
      event.preventDefault()
      finish(null)
    })

    dialog.addEventListener('close', () => {
      finish(null)
    })

    dialog.addEventListener('click', (event) => {
      if (event.target !== dialog) return
      if (canUseModalDialog) {
        const rect = card.getBoundingClientRect()
        const insideCard =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom
        if (!insideCard) finish(null)
      } else {
        finish(null)
      }
    })

    closeBtn.onclick = () => finish(null)
    cancelBtn.onclick = () => finish(null)
    selectBtn.onclick = () => {
      if (listing) finish(listing.path)
    }

    upBtn.onclick = () => {
      if (listing?.parentPath) void loadDirectory(listing.parentPath)
    }

    editPathBtn.onclick = () => {
      if (editingPath) {
        const raw = pathInput.value.trim()
        if (raw) void loadDirectory(raw, true)
        else closePathEditor()
      } else {
        openPathEditor()
      }
    }

    pathForm.onsubmit = (event) => {
      event.preventDefault()
      if (composing) return
      const raw = pathInput.value.trim()
      if (!raw) {
        closePathEditor()
        return
      }
      void loadDirectory(raw, true)
    }

    hiddenBtn.onclick = () => {
      showHidden = !showHidden
      hiddenBtn.setAttribute('aria-pressed', String(showHidden))
      renderList()
    }

    newFolderBtn.onclick = () => {
      if (creatingFolder) closeCreateBar()
      else openCreateBar()
    }
    createCancelBtn.onclick = () => closeCreateBar()
    createForm.onsubmit = (event) => {
      event.preventDefault()
      if (composing) return
      void submitCreateFolder()
    }

    ;(document.body ?? document.documentElement).append(dialog)
    if (canUseModalDialog) {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      dialog.showModal()
      card.focus()
    } else {
      card.focus()
      document.addEventListener('keydown', onFallbackEscape, true)
    }

    fitViewport()
    viewport?.addEventListener('resize', fitViewport)
    viewport?.addEventListener('scroll', fitViewport)
    window.addEventListener('resize', fitViewport)
    void loadDirectory(undefined)
  })
}

export function installDirectoryPicker(options: DirectoryPickerOptions): void {
  const { globals, routedFetch, language, say } = options
  let inflight: Promise<string | null> | null = null

  const pick = (): Promise<string | null> => {
    if (inflight) return inflight
    const pending = openRemoteDirectoryPicker({ routedFetch, language, say }).finally(() => {
      if (inflight === pending) inflight = null
    })
    inflight = pending
    return pending
  }

  globals.__DSH_DIRECTORY_PICKER__ = { pick }

  // Route both native and browse Host compositions through directory.browser.native so every
  // remote add-workspace entry opens Carry's mobile-optimized directory picker instead of a
  // desktop chooser or desktop-sized two-column browser.
  const forcedBackend = Object.freeze({ kind: 'native' as const })
  try {
    Object.defineProperty(globals, '__DSH_DIRECTORY_PICKER_BACKEND__', {
      configurable: true,
      enumerable: true,
      get: () => forcedBackend,
      set: () => {
        /* Keep Carry's remote picker active regardless of Host index injection. */
      },
    })
  } catch {
    globals.__DSH_DIRECTORY_PICKER_BACKEND__ = forcedBackend
  }
}
