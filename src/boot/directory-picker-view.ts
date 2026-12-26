import type { SayFn } from './types.js'
import DIRECTORY_PICKER_CSS from './directory-picker-style.css?carry-inline'
const PICKER_DIALOG_ID = 'dsh-rc-dir-picker'
const PICKER_STYLE_ID = 'dsh-rc-dir-picker-style'
const SVG_NS = 'http://www.w3.org/2000/svg'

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

export const ICONS = {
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

export function createPickerView(say: SayFn, canUseModalDialog: boolean) {
  ensureStyle()
  const existing = document.getElementById(PICKER_DIALOG_ID)
  if (existing) existing.dispatchEvent(new Event('close'))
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

  return {
    dialog,
    card,
    newFolderBtn,
    closeBtn,
    pathbar,
    upBtn,
    crumbsEl,
    pathForm,
    pathInput,
    editPathBtn,
    pathErrorEl,
    quickStrip,
    hiddenBtn,
    createWrap,
    createForm,
    createInput,
    createCancelBtn,
    createSubmitBtn,
    createErrorEl,
    body,
    loadingPill,
    listEl,
    targetPathEl,
    cancelBtn,
    selectBtn,
    toastEl,
  }
}
