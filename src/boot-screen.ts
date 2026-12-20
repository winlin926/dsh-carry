export interface BootFrame {
  stage: string
  count?: string
  detail?: string
  progress: number | 'pending' | null
  complete?: boolean
  announcement: string
}

/** DSH's whale mark, inlined so the startup logo never depends on a second request to the Host (or the relay). */
const WHALE_PATH =
  'M48.8354 10.0479C48.3232 9.79199 48.1025 10.2798 47.8032 10.5278C47.7007 10.6079 47.6143 10.7119 47.5273 10.8076C46.7793 11.624 45.9048 12.1597 44.7622 12.0957C43.0923 12 41.666 12.5356 40.4058 13.8398C40.1377 12.2319 39.2476 11.272 37.8926 10.6558C37.1836 10.3359 36.4668 10.0156 35.9702 9.31982C35.6235 8.82373 35.5293 8.27197 35.356 7.72754C35.2456 7.3999 35.1353 7.06396 34.7651 7.00781C34.3633 6.94385 34.2056 7.2876 34.0479 7.57568C33.418 8.75195 33.1733 10.0479 33.1973 11.3599C33.2524 14.312 34.4736 16.6641 36.8999 18.3359C37.1758 18.5278 37.2466 18.7197 37.1597 19C36.9946 19.5757 36.7974 20.1357 36.624 20.7119C36.5137 21.0801 36.3486 21.1597 35.9624 21C34.6309 20.4321 33.481 19.5918 32.4644 18.5757C30.7393 16.8721 29.1792 14.9917 27.2334 13.52C26.7764 13.1758 26.3193 12.856 25.8467 12.5518C23.8618 10.584 26.1069 8.96777 26.627 8.77588C27.1704 8.57568 26.8159 7.8877 25.0591 7.896C23.3022 7.90381 21.6953 8.50391 19.647 9.30371C19.3477 9.42383 19.0322 9.51172 18.7095 9.58398C16.8501 9.22363 14.9199 9.14355 12.9033 9.37598C9.10596 9.80762 6.07275 11.6396 3.84326 14.7681C1.16455 18.5278 0.53418 22.7998 1.30664 27.2559C2.11768 31.9521 4.46582 35.8398 8.07373 38.8799C11.8159 42.0322 16.1255 43.5762 21.041 43.2803C24.0269 43.104 27.3516 42.6963 31.1016 39.4561C32.0469 39.936 33.0396 40.1279 34.686 40.272C35.9546 40.3921 37.1758 40.208 38.1211 40.0078C39.6021 39.688 39.4995 38.2881 38.9639 38.0322C34.623 35.9678 35.5762 36.8081 34.71 36.1279C36.9155 33.4639 40.2402 30.6958 41.54 21.728C41.6426 21.0161 41.5557 20.5679 41.54 19.9917C41.5322 19.6396 41.6108 19.5039 42.0049 19.4639C43.0923 19.3359 44.1479 19.0317 45.1167 18.4878C47.9292 16.9199 49.064 14.3438 49.3315 11.2559C49.3711 10.7837 49.3237 10.2959 48.8354 10.0479ZM24.3262 37.8398C20.1196 34.4639 18.0791 33.3521 17.2358 33.3999C16.4482 33.4482 16.5898 34.3682 16.7632 34.9678C16.9443 35.5601 17.1812 35.9683 17.5117 36.4878C17.7402 36.832 17.8979 37.3442 17.2832 37.728C15.9282 38.584 13.5728 37.4399 13.4624 37.3838C10.7207 35.7358 8.42822 33.5601 6.81348 30.584C5.25342 27.7197 4.34766 24.6479 4.19775 21.3677C4.1582 20.5757 4.38672 20.2959 5.15869 20.1519C6.17529 19.96 7.22314 19.9199 8.23926 20.0718C12.5327 20.7119 16.1885 22.6719 19.2529 25.7759C21.002 27.5439 22.3252 29.6558 23.6885 31.7202C25.1377 33.9121 26.6978 36 28.6831 37.7119C29.3843 38.312 29.9434 38.7681 30.479 39.104C28.8643 39.2881 26.1699 39.3281 24.3262 37.8398ZM26.3433 24.6001C26.3433 24.248 26.6191 23.9678 26.9658 23.9678C27.0444 23.9678 27.1152 23.9839 27.1782 24.0078C27.2651 24.04 27.3438 24.0879 27.4067 24.1602C27.5171 24.272 27.5801 24.4321 27.5801 24.6001C27.5801 24.9521 27.3042 25.2319 26.9575 25.2319C26.6108 25.2319 26.3433 24.9521 26.3433 24.6001ZM32.6064 27.8799C32.2046 28.0479 31.8027 28.1919 31.4165 28.208C30.8179 28.2397 30.1641 27.9922 29.8096 27.688C29.2583 27.2158 28.8643 26.9521 28.6987 26.1279C28.6279 25.7759 28.6675 25.2319 28.7305 24.9199C28.8721 24.248 28.7144 23.8159 28.2495 23.4238C27.8716 23.104 27.3911 23.0161 26.8633 23.0161C26.666 23.0161 26.4849 22.9277 26.3511 22.856C26.1304 22.7441 25.9492 22.4639 26.1226 22.1201C26.1777 22.0078 26.4458 21.7358 26.5088 21.688C27.2256 21.272 28.0527 21.4077 28.8169 21.7197C29.5259 22.0161 30.0615 22.5601 30.834 23.3281C31.6216 24.2559 31.7632 24.5117 32.2124 25.208C32.5669 25.752 32.8901 26.312 33.1104 26.9521C33.2446 27.3521 33.0713 27.6802 32.6064 27.8799Z'
export const WHALE_SVG = `<svg viewBox="0 0 50 50" fill="currentColor" aria-hidden="true" focusable="false"><path d="${WHALE_PATH}"/></svg>`

export function createBootScreen(language: 'zh' | 'en' = 'zh') {
  const fadeMs = 100
  const en = language === 'en'
  const lang = en ? 'en' : 'zh-CN'
  const make = (tag: string, className: string, parent?: HTMLElement) => {
    const element = document.createElement(tag)
    element.className = className
    parent?.append(element)
    return element
  }
  const write = (element: HTMLElement, text: string) => {
    if (element.textContent !== text) element.textContent = text
  }
  const style = document.createElement('style')
  style.id = 'dsh-rc-boot-style'
  style.textContent = `#dsh-rc-boot-screen{position:fixed;inset:0;z-index:2147483645;display:grid;place-items:center;box-sizing:border-box;padding:64px max(20px,env(safe-area-inset-right)) 64px max(20px,env(safe-area-inset-left));background:Canvas;color:CanvasText;color-scheme:light dark;font:14px/1.5 system-ui,sans-serif;pointer-events:none;transition:opacity ${fadeMs}ms ease-out}
#dsh-rc-boot-screen[data-theme=light]{color-scheme:light}
#dsh-rc-boot-screen[data-theme=dark]{color-scheme:dark}
#dsh-rc-boot-screen .theme{position:absolute;top:max(16px,env(safe-area-inset-top));right:max(16px,env(safe-area-inset-right));display:flex;align-items:center;padding:4px;gap:2px;border:1px solid color-mix(in srgb,CanvasText 12%,Canvas);border-radius:999px;background:color-mix(in srgb,CanvasText 5%,Canvas);box-shadow:0 3px 14px color-mix(in srgb,CanvasText 8%,transparent);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);pointer-events:auto}
#dsh-rc-boot-screen .theme button{appearance:none;display:flex;align-items:center;justify-content:center;gap:5px;border:1px solid transparent;border-radius:999px;min-width:44px;min-height:40px;padding:0 10px;background:transparent;color:GrayText;font:inherit;font-size:12px;font-weight:550;white-space:nowrap;cursor:pointer}
#dsh-rc-boot-screen .theme button svg{width:14px;height:14px;flex:none}
#dsh-rc-boot-screen .theme button:hover:not([aria-pressed=true]){background:color-mix(in srgb,CanvasText 6%,Canvas);color:CanvasText}
#dsh-rc-boot-screen .theme button[aria-pressed=true]{border-color:color-mix(in srgb,CanvasText 9%,Canvas);background:Canvas;color:CanvasText;box-shadow:0 1px 4px color-mix(in srgb,CanvasText 10%,transparent)}
#dsh-rc-boot-screen .theme button:focus-visible{outline:2px solid CanvasText;outline-offset:2px}
#dsh-rc-boot-screen .content{display:grid;justify-items:center;grid-template-rows:auto auto minmax(30px,auto) minmax(22px,auto) minmax(22px,auto) 6px;row-gap:3px;width:min(100%,320px);min-width:0;text-align:center;overflow-wrap:anywhere}
#dsh-rc-boot-screen .whale{width:88px;height:88px;color:CanvasText}
#dsh-rc-boot-screen .whale svg{display:block;width:100%;height:100%}
#dsh-rc-boot-screen .brand{margin:0 0 23px;color:GrayText;font-size:12px;font-weight:600}
#dsh-rc-boot-screen .stage{font-size:21px;font-weight:600}
#dsh-rc-boot-screen .count{font-size:14px;font-variant-numeric:tabular-nums}
#dsh-rc-boot-screen .detail{color:GrayText;font-size:13px}
#dsh-rc-boot-screen .track{position:relative;width:min(88%,280px);height:4px;align-self:end;transform:translateY(14px);overflow:hidden;border-radius:4px;background:color-mix(in srgb,CanvasText 15%,Canvas)}
#dsh-rc-boot-screen .fill{height:100%;max-width:100%;overflow:hidden;background:CanvasText;transition:width 180ms ease-out}
#dsh-rc-boot-screen .sweep{display:block;width:36%;height:100%;background:linear-gradient(90deg,transparent,color-mix(in srgb,Canvas 72%,transparent),transparent);animation:dsh-rc-sweep 1.6s ease-in-out infinite}
#dsh-rc-boot-screen .track[data-pending=true] .fill{display:none}
#dsh-rc-boot-screen .track[data-pending=true]::after{content:'';position:absolute;inset:0 auto 0 0;width:36%;background:linear-gradient(90deg,transparent,GrayText,transparent);animation:dsh-rc-sweep 1.6s ease-in-out infinite}
#dsh-rc-boot-screen[data-ready=true] .content{grid-template-rows:auto auto;gap:6px}
#dsh-rc-boot-screen[data-ready=true] :is(.brand,.whale,.count,.track){display:none}
#dsh-rc-boot-screen[data-fade=true]{opacity:0}
#dsh-rc-boot-live{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@keyframes dsh-rc-sweep{from{transform:translateX(-100%)}to{transform:translateX(285%)}}
@media(max-height:440px){#dsh-rc-boot-screen .whale{width:56px;height:56px}#dsh-rc-boot-screen .brand{margin-bottom:8px}}
@media(prefers-reduced-motion:reduce){#dsh-rc-boot-screen,#dsh-rc-boot-screen .fill{transition:none}#dsh-rc-boot-screen .sweep{display:none}#dsh-rc-boot-screen .track[data-pending=true]::after{animation:none;transform:translateX(89%)}}`
  const root = make('div', '')
  root.id = 'dsh-rc-boot-screen'
  root.setAttribute('lang', lang)
  const theme = make('div', 'theme', root)
  theme.setAttribute('role', 'group')
  theme.setAttribute('aria-label', en ? 'Startup theme' : '启动页配色')
  const themeKey = 'dsh-rc-boot-theme'
  let selected = 'system'
  try {
    selected = window.localStorage?.getItem(themeKey) ?? 'system'
  } catch {
    /* storage is optional */
  }
  if (selected !== 'light' && selected !== 'dark') selected = 'system'
  const buttons = (['system', 'light', 'dark'] as const).map((value, index) => {
    const button = make('button', '', theme) as HTMLButtonElement
    button.type = 'button'
    const label = (en ? ['System', 'Light', 'Dark'] : ['跟随系统', '亮色', '暗色'])[index]!
    const icon = [
      '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
      '<path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/>',
    ][index]!
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${label}</span>`
    button.setAttribute('aria-label', label)
    button.title = label
    button.onclick = () => {
      selectTheme(value)
      try {
        window.localStorage?.setItem(themeKey, value)
      } catch {
        /* storage is optional */
      }
    }
    return { value, button }
  })
  function selectTheme(value: string) {
    root.dataset.theme = value
    for (const entry of buttons) entry.button.setAttribute('aria-pressed', String(entry.value === value))
  }
  selectTheme(selected)
  const content = make('div', 'content', root)
  make('div', 'whale', content).innerHTML = WHALE_SVG
  make('div', 'brand', content).textContent = 'DeepSeek Harness'
  const stage = make('div', 'stage', content),
    count = make('div', 'count', content),
    detail = make('div', 'detail', content)
  const track = make('div', 'track', content)
  track.setAttribute('aria-hidden', 'true')
  const fill = make('div', 'fill', track)
  make('span', 'sweep', fill)
  const live = make('div', '')
  live.id = 'dsh-rc-boot-live'
  live.setAttribute('lang', lang)
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  live.setAttribute('aria-atomic', 'true')
  const mount = () => {
    const host = document.body ?? document.documentElement
    if (root.parentElement !== host) host.append(live, root)
  }
  document.head.append(style)
  mount()
  return {
    fadeMs,
    mount,
    paint(frame: BootFrame) {
      mount()
      write(stage, frame.stage)
      write(count, frame.count ?? '')
      write(detail, frame.detail ?? '')
      root.dataset.ready = String(!!frame.complete)
      theme.style.display = frame.complete ? 'none' : ''
      track.style.display = frame.progress === null ? 'none' : ''
      track.dataset.pending = String(frame.progress === 'pending')
      fill.style.width = typeof frame.progress === 'number' ? frame.progress * 100 + '%' : ''
      write(live, frame.announcement)
    },
    hideControls() {
      theme.remove()
    },
    fade() {
      root.dataset.fade = 'true'
    },
    remove() {
      root.remove()
      live.remove()
      style.remove()
    },
  }
}
