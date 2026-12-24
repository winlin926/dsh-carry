import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { dashboard, receiver, store, sync } from './server.mjs'

test('separate admin and ingestion, validate payloads, deduplicate across clients', async (t) => {
  const data = store(':memory:')
  const password = randomUUID()
  const listen = async (server) => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return 'http://127.0.0.1:' + server.address().port
  }
  const api = await listen(receiver(data))
  const view = await listen(dashboard(data, password))
  const day = new Date(Date.now() + 28800000).toISOString().slice(0, 10)
  const nonce = randomUUID()
  const post = async (fields) =>
    (
      await fetch(api + '/v1/usage', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ day, nonce, channel: 'app', ...fields }),
      })
    ).status
  assert.equal((await fetch(api)).status, 404)
  assert.equal((await fetch(view)).status, 401)
  assert.equal(await post({ url: 'unexpected' }), 400)
  assert.equal(await post({ day: '2000-01-01' }), 400)
  assert.equal(await post({ channel: 'other' }), 400)
  assert.equal(await post({ nonce: 'invalid' }), 400)
  assert.equal(await post({}), 204)
  assert.equal(await post({}), 204)
  assert.equal(await post({ channel: 'browser' }), 204)
  assert.equal(await post({ nonce: randomUUID() }), 204)
  assert.deepEqual({ ...data.db.prepare('select * from totals').get() }, { day, hosts: 2, browser: 1, app: 2 })
  await sync(data, async (url) =>
    url.includes('npmjs')
      ? { downloads: [{ day, downloads: 1234 }], end: day }
      : [
          {
            assets: [
              { name: 'one.apk', download_count: 52 },
              { name: 'one.apk.sha256', download_count: 13 },
            ],
          },
        ],
  )
  const result = await fetch(view, {
    headers: { authorization: 'Basic ' + Buffer.from('owner:' + password).toString('base64') },
  })
  assert.equal(result.status, 200)
  const html = await result.text()
  assert.ok(html.includes('1,234') && html.includes('>52<') && !html.includes(nonce))
  assert.ok(!html.includes('今日使用') && !html.includes('活跃主机'))
  data.db.close()
})
import { series } from './view.mjs'
test('daily samples replace same-day totals, preserve gaps and reject counter resets', () => {
  const data = store(':memory:')
  for (const [day, n] of [
    [1, 21],
    [2, 23],
    [2, 25],
    [3, 25],
    [4, 0],
    [6, 11],
  ]) {
    data.save([['tgz', n, '2026-12-0' + day]])
  }
  const history = data.db.prepare('select * from history').all()
  assert.equal(history.length, 5)
  assert.deepEqual(
    series('2026-12-06', history, 'tgz')
      .slice(-6)
      .map((p) => p.n),
    [undefined, 4, 0, undefined, undefined, undefined],
  )
  data.db.close()
})
