import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { render } from './view.mjs'

const today = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10)
export function store(path) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS seen(day TEXT, nonce TEXT PRIMARY KEY, browser INTEGER, app INTEGER);
    CREATE TABLE IF NOT EXISTS totals(day TEXT PRIMARY KEY, hosts INTEGER, browser INTEGER, app INTEGER);
    CREATE TABLE IF NOT EXISTS downloads(source TEXT PRIMARY KEY, n INTEGER, stamp TEXT);
    CREATE TABLE IF NOT EXISTS history(source TEXT, day TEXT, n INTEGER, PRIMARY KEY(source,day));
    INSERT OR IGNORE INTO history SELECT source,stamp,n FROM downloads WHERE source IN ('apk','tgz');`)
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      fn()
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  let lastDay
  function expire() {
    const day = today()
    if (day === lastDay) return
    db.prepare('DELETE FROM seen WHERE day <> ?').run(day)
    lastDay = day
  }
  expire()
  return {
    db,
    expire,
    save(rows, daily = []) {
      transaction(() => {
        const saveDay = db.prepare('INSERT OR REPLACE INTO history VALUES(?,?,?)')
        for (const { day, downloads } of daily) {
          if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isSafeInteger(downloads) || downloads < 0)
            throw Error('Invalid daily count')
          saveDay.run('npm', day, downloads)
        }
        for (const row of rows) {
          if (!Number.isSafeInteger(row[1]) || row[1] < 0 || !/^\d{4}-\d\d-\d\d$/.test(row[2]))
            throw Error('Invalid data')
          db.prepare('INSERT OR REPLACE INTO downloads VALUES(?,?,?)').run(...row)
          if (row[0] !== 'npm') saveDay.run(row[0], row[2], row[1])
        }
      })
    },
    count({ day, nonce, channel }) {
      expire()
      transaction(() => {
        const old = db.prepare('SELECT * FROM seen WHERE nonce=?').get(nonce)
        if (old?.[channel]) return
        const b = Number(channel === 'browser'),
          a = 1 - b
        db.prepare('INSERT OR REPLACE INTO seen VALUES(?,?,?,?)').run(day, nonce, old?.browser || b, old?.app || a)
        db.prepare(`INSERT INTO totals VALUES(?,?,?,?) ON CONFLICT(day) DO UPDATE SET
          hosts=hosts+excluded.hosts,browser=browser+excluded.browser,app=app+excluded.app`).run(
          day,
          Number(!old),
          b,
          a,
        )
      })
    },
  }
}

export function receiver(data) {
  let windowEnd = 0,
    remaining = 0
  return createServer({ requestTimeout: 10000, headersTimeout: 8000 }, async (req, res) => {
    const end = (code) => res.writeHead(code).end()
    if (req.method !== 'POST' || req.url !== '/v1/usage') return end(404)
    if (req.headers['content-type'] !== 'application/json' || req.headers.origin) return end(415)
    if (!(Number(req.headers['content-length']) <= 160)) return end(413)
    if (Date.now() >= windowEnd) {
      remaining = 3000
      windowEnd = Date.now() + 60000
    }
    if (--remaining < 0) return end(429)
    let event
    try {
      let body = ''
      for await (const chunk of req) body += chunk
      event = JSON.parse(body)
      if (
        Object.keys(event).length !== 3 ||
        event.day !== today() ||
        !['browser', 'app'].includes(event.channel) ||
        typeof event.nonce !== 'string' ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(event.nonce)
      )
        return end(400)
    } catch {
      return end(400)
    }
    try {
      data.count(event)
      end(204)
    } catch {
      end(503)
    }
  })
}

export function dashboard(data, password, usageEnabled = false) {
  if (!password || password.length < 24) throw Error('Set a strong dashboard password (24+ characters)')
  const auth = Buffer.from('Basic ' + Buffer.from('owner:' + password).toString('base64'))
  return createServer((req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
    const supplied = Buffer.from(req.headers.authorization ?? '')
    if (supplied.length !== auth.length || !timingSafeEqual(supplied, auth))
      return res.writeHead(401, { 'www-authenticate': 'Basic realm="Carry"' }).end()
    if (req.url !== '/' || req.method !== 'GET') return res.writeHead(404).end()
    try {
      const rows = data.db.prepare('SELECT * FROM totals ORDER BY day DESC LIMIT 30').all()
      const downloads = data.db.prepare('SELECT * FROM downloads').all()
      res.setHeader('content-type', 'text/html; charset=utf-8')
      const history = data.db
        .prepare("SELECT * FROM history WHERE day >= date(?, '-32 days') ORDER BY day")
        .all(today())
      res.end(render(today(), rows, downloads, usageEnabled, history))
    } catch {
      res.writeHead(503).end()
    }
  })
}

async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!r.ok) throw Error('Download API unavailable')
  return r.json()
}
export async function sync(data, read = get) {
  const jobs = await Promise.allSettled([
    (async () => {
      const npm = await read('https://api.npmjs.org/downloads/range/last-month/@winlin926%2Fdsh-carry')
      if (!npm.downloads.length || npm.downloads.at(-1).day !== npm.end) throw Error('Missing daily downloads')
      const total = npm.downloads.reduce((sum, row) => sum + row.downloads, 0)
      data.save([['npm', total, npm.end]], npm.downloads)
    })(),
    (async () => {
      let apk = 0,
        tgz = 0
      for (let page = 1; ; page++) {
        const releases = await read(
          'https://api.github.com/repos/winlin926/dsh-carry/releases?per_page=100&page=' + page,
        )
        for (const release of releases)
          for (const asset of release.assets) {
            if (asset.name.endsWith('.apk')) apk += asset.download_count
            if (asset.name.endsWith('.tgz')) tgz += asset.download_count
          }
        if (releases.length < 100) break
      }
      data.save([
        ['apk', apk, today()],
        ['tgz', tgz, today()],
      ])
    })(),
  ])
  if (jobs.some((j) => j.status === 'rejected'))
    console.warn('Download sync incomplete. Keeping last successful counts.')
}

if (import.meta.main) {
  const data = store('/data/carry.sqlite')
  const password = readFileSync('/run/secrets/dashboard', 'utf8').trim()
  const usageEnabled = process.env.CARRY_USAGE_ENABLED === '1'
  dashboard(data, password, usageEnabled).listen(8092, '0.0.0.0')
  if (usageEnabled) receiver(data).listen(8091, '0.0.0.0')
  void sync(data)
  setInterval(() => void sync(data), 6 * 3600000)
  setInterval(data.expire, 60000)
}
