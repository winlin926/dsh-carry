const fmt = (n) => (n == null ? '—' : n.toLocaleString('zh-CN'))
const channels = [
  ['npm', 'npm', '#087b70'],
  ['tgz', 'GitHub 插件', '#3565c4'],
  ['apk', 'GitHub APK', '#9751b7'],
]
const dateBefore = (end, i) => new Date(Date.parse(end) - i * 86400000).toISOString().slice(0, 10)

export function series(end, history, source) {
  const values = new Map(history.filter((r) => r.source === source).map((r) => [r.day, r.n]))
  return Array.from({ length: 30 }, (_, i) => {
    const day = dateBefore(end, 29 - i),
      n = values.get(day),
      prev = values.get(dateBefore(day, 1))
    return { day, n: source === 'npm' ? n : n >= prev ? n - prev : undefined }
  })
}

function chart(points, label, color) {
  const known = points.filter((p) => p.n != null)
  if (!known.length) return '<p class="empty">已开始记录累计下载量。取得连续两天的快照后，这里将显示每日增量。</p>'
  const ceil = Math.max(4, Math.ceil(Math.max(...known.map((p) => p.n)) / 40) * 40)
  const x = (i) => 46 + i * 26,
    y = (n) => 208 - (184 * n) / ceil
  const grid = [0, 1, 2, 3, 4]
    .map(
      (i) =>
        `<path d="M46 ${y((ceil * i) / 4)}H800" stroke="#e5eaf0"/><text x="36" y="${y((ceil * i) / 4) + 4}" text-anchor="end">${fmt((ceil * i) / 4)}</text>`,
    )
    .join('')
  const dates = points
    .map(({ day }, i) =>
      i % 5 === 0 || i === 29
        ? `<text x="${x(i)}" y="235" text-anchor="middle">${day.slice(5).replace('-', '/')}</text>`
        : '',
    )
    .join('')
  const line = points
    .map(({ n }, i) => (n == null ? '' : (points[i - 1]?.n == null ? 'M' : 'L') + x(i) + ' ' + y(n)))
    .join(' ')
  const dots = points
    .map(({ n, day }, i) =>
      n == null
        ? ''
        : `<g><circle cx="${x(i)}" cy="${y(n)}" r="3.6" stroke="white" stroke-width="1.5" fill="${color}"/><rect x="${x(i) - 12}" y="0" width="24" height="215" fill="transparent"><title>${day} · ${fmt(n)} 次</title></rect></g>`,
    )
    .join('')
  const peak = known.reduce((best, p) => (p.n > best.n ? p : best))
  return `<p>最近一日 <strong>${fmt(known.at(-1).n)}</strong> 次　·　单日最高 <strong>${fmt(peak.n)}</strong> 次（${peak.day.slice(5)}）</p>
  <svg viewBox="0 0 832 248" role="img" aria-label="${label} 每日下载量">${grid}${dates}<path d="${line}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round"/>${dots}</svg>`
}

export function render(day, rows, downloads, usageEnabled = false, history = []) {
  const info = Object.fromEntries(downloads.map((d) => [d.source, d]))
  const tile = (label, n, note, color) =>
    `<article style="--accent:${color}"><span>${label}</span><b>${fmt(n)}</b><small>${note}</small></article>`
  const today = rows.find((r) => r.day === day) ?? { hosts: 0, browser: 0, app: 0 }
  const curves = channels
    .map(([key, label, color]) => {
      const points = series(info[key]?.stamp ?? day, history, key)
      const note =
        key === 'npm'
          ? '按 npm 官方日期（UTC）统计，数据可能延迟。'
          : '按北京时间相邻两天的最后一次采样计算，今天尚未结束。缺测或累计数下降时留空。'
      return `<section class="curve ${key}">${chart(points, label, color)}<small>${note}</small>
    <details><summary>逐日明细</summary><table><thead><tr><th>日期</th><th>${label} 下载次数</th></tr></thead><tbody>${points
      .reverse()
      .map((p) => `<tr><td>${p.day}</td><td>${fmt(p.n)}</td></tr>`)
      .join('')}</tbody></table></details></section>`
    })
    .join('')
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH Carry · 下载统计</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f6f8;color:#14283e;font:15px/1.6 system-ui;font-variant-numeric:tabular-nums}
main{max-width:1020px;margin:auto;padding:32px 4vw}header,.tiles{display:flex;align-items:center;justify-content:space-between;gap:14px}
header{margin-bottom:22px}h1{font-size:22px;margin:0}h2{font-size:17px;display:inline-block;margin:0 16px 14px 0}
article,.panel{background:white;border:1px solid #dfe7ed;border-radius:16px;padding:20px;min-width:0}article{flex:1}
article span:before{content:'';display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--accent);margin-right:7px}
b{display:block;font-size:34px}small,p,svg{color:#52677c}strong{color:#14283e}table{width:100%;border-collapse:collapse}
td,th{text-align:right;padding:8px 4px;border-bottom:1px solid #edf1f5}td:first-child,th:first-child{text-align:left}
.panel{margin-top:18px}.curve{display:none}input{position:absolute;opacity:0;width:1px}
label{display:inline-block;cursor:pointer;padding:6px 12px;border-radius:8px;font-size:14px;color:#52677c}
input:checked+label{background:#e6f4f1;color:#075e54;font-weight:600}input:focus-visible+label{outline:2px solid #3565c4}
#npm:checked~.npm,#tgz:checked~.tgz,#apk:checked~.apk{display:block}
svg{width:100%;display:block;fill:currentColor;font-size:13px}g:hover circle{r:6px}
details{margin-top:12px}summary{cursor:pointer;color:#096e65}.empty{padding:48px 12px;text-align:center}
@media(max-width:650px){main{padding:14px}header{flex-wrap:wrap}.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}article:first-child{grid-column:span 2}article,.panel{padding:12px}body{font-size:13px}label{padding:5px 7px}h2{display:block}svg{font-size:18px}b{font-size:27px}}
</style><main><header><h1>DSH Carry · 下载统计</h1><small>${day} · 每 6 小时同步</small></header>
<div class="tiles">${channels.map(([key, label, color]) => tile(label + (key === 'npm' ? ' · 近 30 天' : ' · 累计'), info[key]?.n, info[key] ? '截至 ' + info[key].stamp : '等待首次同步', color)).join('')}</div>
<div class="panel"><h2>每日下载趋势 · 近 30 天</h2>${channels.map(([key, label]) => `<input type="radio" name="channel" id="${key}" ${key === 'npm' ? 'checked' : ''}><label for="${key}">${label}</label>`).join('')}${curves}</div>
<p>GitHub 只统计现存发布附件。重复下载和版本更新可能计入，下载次数不代表用户人数。</p>
${usageEnabled ? `<h2>今日使用</h2><div class="tiles">${tile('活跃主机', today.hosts, '两端合并去重', '#087b70')}${tile('浏览器', today.browser, '使用该端的主机', '#3565c4')}${tile('Android App', today.app, '使用该端的主机', '#9751b7')}</div><p>仅含允许共享且成功上报的主机。</p><table><tr><th>日期</th><th>活跃主机</th><th>浏览器</th><th>App</th></tr>${rows.map((r) => `<tr><td>${r.day}</td><td>${r.hosts}</td><td>${r.browser}</td><td>${r.app}</td></tr>`).join('')}</table>` : ''}</main></html>`
}
