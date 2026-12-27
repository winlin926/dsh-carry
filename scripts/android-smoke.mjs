// Run on an idle, paired Debug install with LAN auto-connect and no unsaved work.
// Cold runs explicitly stop only Carry. Never send a message or change device settings.
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const app = 'com.winlin926.dshcarry'
function adb(...args) {
  return execFileSync('adb', args, { encoding: 'utf8', timeout: 15_000, windowsHide: true })
}
function eventLog() {
  const json = adb('shell', 'run-as', app, 'cat', 'files/launch-timing.json')
  try {
    return JSON.parse(json).events
  } catch {
    // A concurrent flush may have truncated the previous snapshot.
    return []
  }
}
function requireForeground() {
  const focus = adb('shell', 'dumpsys', 'window')
    .split('\n')
    .find((line) => line.includes('mCurrentFocus='))
  if (!focus?.includes(app + '/') || !focus.includes('SessionWebViewActivity'))
    throw new Error('Open an idle Carry session and keep the phone unlocked.')
}
function read(events) {
  const event = (name) => events.find((e) => e.name === name)
  return {
    loadMs: event('load_uri')?.atMs,
    reactMs: event('web_react_first_frame')?.atMs,
    visibleMs: event('launch_overlay_hidden')?.atMs ?? event('session_reused')?.atMs,
    editableMs: event('web_composer_editable')?.atMs,
    connectedComposerMs: event('web_composer_connected')?.atMs,
    connectedMs: event('web_ws_connected')?.atMs,
    route: event('web_ws_connected')?.route,
  }
}

const count = process.argv[2] === '--cold' ? Number(process.argv[3]) : 0
if (!Number.isInteger(count) || count < 0 || count > 10 || (process.argv.length > 2 && !count))
  throw new Error('Usage: pnpm qa:android [--cold 1..10]')
adb('get-state')
if (!count) {
  const events = eventLog()
  console.table([read(events)])
  const wifi = events.findLastIndex((e) => e.name === 'network_change' && e.type === 'wifi')
  if (wifi >= 0) {
    const timeline = events.slice(wifi + 1)
    const end = timeline.findIndex((e) => e.name === 'network_change')
    const window = end < 0 ? timeline : timeline.slice(0, end)
    const sinceWifi = (name) => {
      const event = window.find((e) => e.name === name)
      return event ? event.atMs - events[wifi].atMs : undefined
    }
    console.table([
      {
        reachableMs: sinceWifi('web_network_reachable'),
        dialMs: sinceWifi('web_lan_dial'),
        socketOpenMs: sinceWifi('web_lan_open'),
        sessionMs: sinceWifi('web_ws_reconnected'),
        attempts: window.filter((e) => e.name === 'web_lan_dial').length,
        wakes: window.filter((e) => e.name === 'web_carrier_wake').length,
      },
    ])
  }
}
const runs = []
for (let i = 0; i < count; i++) {
  requireForeground()
  const previous = JSON.stringify(eventLog())
  const result = adb('shell', 'am', 'start', '-S', '-W', '-n', app + '/.ui.LaunchRouterActivity')
  if (!result.includes('Status: ok')) throw new Error('Activity did not start.')
  const deadline = Date.now() + 30_000
  let sample
  do {
    await delay(500)
    const events = eventLog()
    if (JSON.stringify(events) === previous) continue
    sample = read(events)
    if (sample.connectedMs && sample.visibleMs) break
  } while (Date.now() < deadline)
  console.log(i + 1, sample)
  if (!sample?.visibleMs || !sample.connectedMs || sample.route !== 'lan')
    throw new Error('LAN readiness failed, leaving the current page available for inspection.')
  requireForeground()
  runs.push(sample)
  await delay(1000)
}
if (runs.length) {
  const median = (key) => {
    const values = runs.map((row) => row[key]).sort((a, b) => a - b)
    return (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2
  }
  console.table([
    {
      loadMs: median('loadMs'),
      reactMs: median('reactMs'),
      visibleMs: median('visibleMs'),
      connectedMs: median('connectedMs'),
    },
  ])
}
