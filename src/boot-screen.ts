export interface BootFrame {
  stage: string
  count?: string
  detail?: string
  progress: number | 'pending' | null
  complete?: boolean
  announcement: string
}

/** The blue-cyan v2 whale mark, inlined from the read-only brand asset so boot never waits on a request. */
export const WHALE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="210 210 604 604" shape-rendering="geometricPrecision" aria-hidden="true" focusable="false">
<defs>
    <clipPath id="whaleClip">
      <path transform="translate(0,1024) scale(0.025,-0.025)" d="M20065 32084 c-1045 -51 -1817 -171 -2700 -419 -4147 -1164 -7318 -4522 -8229 -8715 -1101 -5066 1259 -10209 5836 -12716 2494 -1366 5487 -1748 7688 -981 623 217 1158 503 1810 968 828 591 1059 693 1595 706 303 8 349 1 980 -131 1223 -256 2090 -178 3000 269 609 300 1224 871 1539 1430 103 183 79 214 -132 166 -387 -88 -823 -106 -1111 -46 -311 65 -517 154 -1056 460 -546 309 -843 450 -1139 539 -465 141 -977 127 -1441 -38 -173 -62 -183 -54 -159 131 113 906 -164 1594 -980 2432 -605 622 -819 1114 -820 1892 -1 412 -14 416 -325 100 -1125 -1142 -1403 -2712 -761 -4306 312 -776 353 -1157 166 -1541 -223 -455 -663 -701 -1556 -868 -2142 -402 -4551 382 -6052 1969 -196 208 -230 247 -390 446 -1089 1358 -1562 3122 -1282 4782 225 1331 1052 2511 2171 3093 178 93 187 89 204 -82 54 -538 -2 -1083 -176 -1704 -78 -279 -79 -326 -9 -408 128 -150 394 -109 817 124 955 526 1827 1614 2276 2839 114 311 87 285 343 325 1327 209 2805 675 3913 1235 436 220 1091 606 1415 834 1142 802 2050 1705 2722 2706 400 597 491 926 372 1345 -144 504 -540 816 -1389 1095 -271 89 -432 165 -670 315 -1633 1027 -3447 1612 -5380 1735 -231 15 -928 27 -1090 19z m6890 -3654 c708 -31 685 -17 493 -305 -856 -1284 -2352 -2529 -3928 -3270 -842 -396 -1347 -578 -2355 -849 -312 -84 -885 -196 -938 -182 -38 9 -43 43 -23 150 17 98 22 127 60 426 71 548 95 1040 78 1589 -15 439 -44 386 273 491 624 206 982 414 1665 965 376 303 600 430 1000 566 770 263 1541 382 2745 422 217 8 734 6 930 -3z m-9525 -2834 c0 -13 -24 -59 -54 -103 -529 -777 -716 -1520 -607 -2418 35 -288 35 -287 -107 -345 -204 -84 -262 -110 -467 -210 -1076 -527 -2071 -1396 -2742 -2395 -835 -1242 -1286 -2823 -1194 -4182 44 -641 -140 33 -253 927 -178 1414 85 3052 701 4354 588 1244 1271 2134 2318 3021 560 474 1377 978 2010 1240 351 145 395 157 395 111z"/>
    </clipPath>

    <!-- Exact inner tail-stem & lower flukes region bounded ONLY by the real lower-left overlap curve -->
    <clipPath id="innerTailClip">
      <path d="M 416,446
               C 340,468 298,530 307,620
               C 309,658 320,692 342,722
               C 362,749 392,772 438,798
               L 810,810 L 810,555 L 395,555 L 395,505 L 414,474 Z"/>
    </clipPath>

    <!-- Outer whale body: bright cyan snout -> ocean blue back/fin/jaw -> royal cobalt outer-left crescent -->
    <linearGradient id="whaleOuterGrad" gradientUnits="userSpaceOnUse" x1="685" y1="275" x2="295" y2="540">
      <stop offset="0%" stop-color="#00D0FE"/>
      <stop offset="22%" stop-color="#04C3FA"/>
      <stop offset="46%" stop-color="#0E9CE4"/>
      <stop offset="68%" stop-color="#1570CE"/>
      <stop offset="86%" stop-color="#1D4EB8"/>
      <stop offset="100%" stop-color="#203EAB"/>
    </linearGradient>

    <!-- Seamless inner-stem darkening: starts at 0% opacity at the pectoral fin junction so there is ZERO seam -->
    <linearGradient id="innerStemDarken" gradientUnits="userSpaceOnUse" x1="414" y1="458" x2="385" y2="735">
      <stop offset="0%" stop-color="#1752B8" stop-opacity="0"/>
      <stop offset="22%" stop-color="#173D9E" stop-opacity="0.58"/>
      <stop offset="48%" stop-color="#122E78" stop-opacity="0.90"/>
      <stop offset="76%" stop-color="#102967" stop-opacity="1"/>
      <stop offset="100%" stop-color="#10275E" stop-opacity="1"/>
    </linearGradient>

    <!-- Seamless brightening from the midnight-navy curl into the royal-blue lower-right tail flukes -->
    <linearGradient id="flukeBrighten" gradientUnits="userSpaceOnUse" x1="475" y1="735" x2="730" y2="655">
      <stop offset="0%" stop-color="#183A96" stop-opacity="0"/>
      <stop offset="35%" stop-color="#1B46AF" stop-opacity="0.72"/>
      <stop offset="70%" stop-color="#1C4EB6" stop-opacity="0.96"/>
      <stop offset="100%" stop-color="#1C58C0" stop-opacity="1"/>
    </linearGradient>

    <!-- Inner signal arc -->
    <linearGradient id="arc1Grad" gradientUnits="objectBoundingBox" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#09ACED"/>
      <stop offset="25%" stop-color="#0E9CE4"/>
      <stop offset="50%" stop-color="#1289D9"/>
      <stop offset="75%" stop-color="#1775CC"/>
      <stop offset="100%" stop-color="#2466C7"/>
    </linearGradient>

    <!-- Outer signal arc -->
    <linearGradient id="arc2Grad" gradientUnits="objectBoundingBox" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0%" stop-color="#00CFF9"/>
      <stop offset="25%" stop-color="#0ABEF3"/>
      <stop offset="50%" stop-color="#0DA5E8"/>
      <stop offset="75%" stop-color="#1784D7"/>
      <stop offset="100%" stop-color="#1E6ACA"/>
    </linearGradient>
  </defs>

  <!-- Main curling whale -->
  <g clip-path="url(#whaleClip)">
    <rect x="200" y="200" width="620" height="620" fill="url(#whaleOuterGrad)"/>
    <g clip-path="url(#innerTailClip)">
      <rect x="290" y="440" width="530" height="380" fill="url(#innerStemDarken)"/>
      <rect x="460" y="540" width="360" height="280" fill="url(#flukeBrighten)"/>
    </g>
  </g>

  <!-- Inner right signal arc -->
  <path transform="translate(0,1024) scale(0.025,-0.025)" d="M27965 24516 c-35 -15 -158 -95 -340 -220 -72 -49 -220 -151 -330 -227 -296 -203 -289 -188 -173 -385 972 -1658 1146 -3655 473 -5424 -100 -263 -357 -794 -504 -1042 -102 -173 -127 -142 412 -502 484 -323 489 -326 537 -301 156 81 743 1345 904 1947 255 952 334 1655 286 2556 -58 1080 -396 2236 -948 3240 -187 342 -234 394 -317 358z" fill="url(#arc1Grad)"/>

  <!-- Outer right signal arc -->
  <path transform="translate(0,1024) scale(0.025,-0.025)" d="M30133 26060 c-758 -514 -747 -505 -727 -579 6 -20 88 -171 184 -336 727 -1253 1133 -2585 1237 -4064 53 -745 -11 -1757 -151 -2396 -13 -60 -38 -175 -56 -255 -150 -696 -356 -1288 -702 -2025 -112 -237 -178 -360 -354 -661 -165 -281 -173 -299 -154 -344 17 -40 228 -189 748 -527 240 -157 235 -158 385 89 319 526 524 941 827 1673 112 268 322 929 394 1235 169 718 269 1357 308 1965 26 398 9 1424 -27 1615 -3 14 -14 108 -25 210 -170 1544 -751 3216 -1523 4385 -117 177 -124 177 -364 15z" fill="url(#arc2Grad)"/>
</svg>`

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
  style.textContent = `#dsh-rc-boot-screen{position:fixed;inset:0;z-index:2147483645;display:grid;place-items:center;box-sizing:border-box;padding:64px max(20px,env(safe-area-inset-right)) 64px max(20px,env(safe-area-inset-left));background:Canvas;color:CanvasText;color-scheme:light dark;font:14px/1.5 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;pointer-events:none;transition:opacity ${fadeMs}ms ease-out}
#dsh-rc-boot-screen[data-theme=light]{color-scheme:light}
#dsh-rc-boot-screen[data-theme=dark]{color-scheme:dark}
#dsh-rc-boot-screen .theme{position:absolute;top:max(10px,env(safe-area-inset-top));right:max(10px,env(safe-area-inset-right));display:flex;align-items:center;gap:1px;padding:2px;border:1px solid color-mix(in srgb,CanvasText 8%,transparent);border-radius:999px;background:color-mix(in srgb,Canvas 70%,transparent);box-shadow:0 2px 10px color-mix(in srgb,CanvasText 6%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);opacity:.48;transition:opacity .2s ease;pointer-events:auto}
#dsh-rc-boot-screen .theme:hover,#dsh-rc-boot-screen .theme:focus-within{opacity:1}
#dsh-rc-boot-screen .theme button{appearance:none;display:flex;align-items:center;justify-content:center;border:0;border-radius:999px;width:30px;height:30px;min-width:30px;min-height:30px;padding:0;background:transparent;color:GrayText;font:inherit;cursor:pointer;transition:background .18s ease,color .18s ease}
#dsh-rc-boot-screen .theme button svg{width:14px;height:14px;flex:none}
#dsh-rc-boot-screen .theme button:hover:not([aria-pressed=true]){background:color-mix(in srgb,CanvasText 6%,Canvas);color:CanvasText}
#dsh-rc-boot-screen .theme button[aria-pressed=true]{background:color-mix(in srgb,CanvasText 8%,Canvas);color:CanvasText}
#dsh-rc-boot-screen .theme button:focus-visible{outline:2px solid CanvasText;outline-offset:2px}
#dsh-rc-boot-screen .content{display:grid;justify-items:center;grid-template-rows:auto auto minmax(30px,auto) 6px;row-gap:0;width:min(100%,320px);min-width:0;text-align:center;overflow-wrap:anywhere}
#dsh-rc-boot-screen .whale{position:relative;z-index:0;display:grid;place-items:center;width:96px;height:96px;border-radius:28px;background:#fff;box-shadow:0 12px 34px rgba(14,156,228,.18),0 3px 10px rgba(29,78,184,.10),inset 0 1px 0 rgba(255,255,255,.95),inset 0 0 0 1px rgba(255,255,255,.7);animation:dsh-rc-badge-breathe 3.2s ease-in-out infinite}
#dsh-rc-boot-screen .whale::before{content:'';position:absolute;inset:-20px;z-index:-1;border-radius:50%;background:radial-gradient(circle,rgba(0,208,254,.34) 0%,rgba(14,156,228,.20) 38%,rgba(29,78,184,.10) 58%,transparent 74%);filter:blur(14px);animation:dsh-rc-halo-breathe 3.2s ease-in-out infinite;pointer-events:none}
#dsh-rc-boot-screen .whale svg{display:block;width:78px;height:78px;filter:drop-shadow(0 3px 6px rgba(14,156,228,.16))}
#dsh-rc-boot-screen .brand{margin:16px 0 4px;color:GrayText;font-size:12px;font-weight:600;letter-spacing:.02em}
#dsh-rc-boot-screen .stage{margin-top:4px;font-size:16px;font-weight:600;letter-spacing:-.01em}
#dsh-rc-boot-screen .count,#dsh-rc-boot-screen .detail{display:none}
#dsh-rc-boot-screen .track{position:relative;width:min(72%,220px);height:6px;margin-top:20px;overflow:hidden;border-radius:999px;background:color-mix(in srgb,CanvasText 12%,Canvas);box-shadow:inset 0 1px 2px color-mix(in srgb,CanvasText 8%,transparent)}
#dsh-rc-boot-screen .fill{position:relative;height:100%;max-width:100%;overflow:hidden;border-radius:999px;background:linear-gradient(90deg, #1D4EB8, #0E9CE4, #00D0FE);box-shadow:0 0 12px rgba(0,208,254,.35);transition:width 280ms cubic-bezier(.22,.61,.36,1)}
#dsh-rc-boot-screen .sweep{display:block;width:42%;height:100%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.62),transparent);animation:dsh-rc-shimmer 1.8s ease-in-out infinite}
#dsh-rc-boot-screen .track[data-pending=true] .fill{display:none}
#dsh-rc-boot-screen .track[data-pending=true]::after{content:'';position:absolute;inset:0 auto 0 0;width:38%;border-radius:999px;background:linear-gradient(90deg, #1D4EB8, #0E9CE4, #00D0FE);animation:dsh-rc-indeterminate 1.5s ease-in-out infinite}
#dsh-rc-boot-screen[data-ready=true] .content{grid-template-rows:auto;gap:0}
#dsh-rc-boot-screen[data-ready=true] :is(.brand,.whale,.count,.detail,.track){display:none}
#dsh-rc-boot-screen[data-ready=true] .stage{margin-top:0;font-size:17px}
#dsh-rc-boot-screen[data-fade=true]{opacity:0}
#dsh-rc-boot-live{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@keyframes dsh-rc-shimmer{from{transform:translateX(-120%)}to{transform:translateX(340%)}}
@keyframes dsh-rc-indeterminate{from{transform:translateX(-110%)}to{transform:translateX(300%)}}
@keyframes dsh-rc-badge-breathe{0%,100%{transform:translateY(0) scale(1)}50%{transform:translateY(-2px) scale(1.015)}}
@keyframes dsh-rc-halo-breathe{0%,100%{opacity:.62;transform:scale(.94)}50%{opacity:1;transform:scale(1.08)}}
@media(max-height:440px){#dsh-rc-boot-screen .whale{width:76px;height:76px;border-radius:22px}#dsh-rc-boot-screen .whale svg{width:62px;height:62px}#dsh-rc-boot-screen .brand{margin-top:10px}}
@media(prefers-reduced-motion:reduce){#dsh-rc-boot-screen,#dsh-rc-boot-screen .fill{transition:none}#dsh-rc-boot-screen .sweep{display:none}#dsh-rc-boot-screen .whale,#dsh-rc-boot-screen .whale::before{animation:none}#dsh-rc-boot-screen .track[data-pending=true]::after{animation:none;transform:translateX(81%)}}`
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
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg>`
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
