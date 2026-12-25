import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../store.mjs'
import { seed } from '../demo.mjs'
import { serverFor } from '../http.mjs'
import { once } from 'node:events'

async function fixture(t) {
  const db = new Store(':memory:')
  seed(db)
  const app = serverFor(db)
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(async () => {
    await new Promise((done) => app.close(done))
    db.close()
  })
  const base = 'http://127.0.0.1:' + app.address().port
  const client = async (user) => {
    let cookie = ''
    const req = async (path, input, headers = {}) => {
      const res = await fetch(base + path, {
        method: input === undefined ? 'GET' : 'POST',
        headers: {
          cookie,
          'content-type': 'application/json',
          ...headers,
        },
        body: input === undefined ? undefined : Buffer.isBuffer(input) ? input : JSON.stringify(input),
      })
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
      const data = res.headers.get('content-type').startsWith('application/json')
        ? await res.json()
        : Buffer.from(await res.arrayBuffer())
      return { status: res.status, data, headers: res.headers }
    }
    if (user) assert.equal((await req('/api/login', { user })).status, 200)
    return {
      req,
      cookie: () => cookie,
      act: (a, v = {}, key) =>
        req('/api/actions/' + a, { circle: 'island-1', ...v }, key ? { 'idempotency-key': key } : {}),
    }
  }
  return { db, app, client }
}

test('sessions rotate, logout invalidates and cross-origin requests fail', async (t) => {
  const { client } = await fixture(t)
  const { req, cookie } = await client()
  assert.equal((await req('/api/home')).status, 401)
  assert.equal((await req('/api/login', { user: 'ops' }, { origin: 'https://example.org' })).status, 403)
  assert.equal((await req('/api/login', { user: 'fan' })).status, 200)
  const old = cookie()
  assert.equal((await req('/api/session/renew', {})).status, 200)
  assert.notEqual(cookie(), old)
  assert.equal((await req('/api/home', undefined, { cookie: old })).status, 401)
  assert.equal((await req('/api/drain', {})).status, 403)
  assert.equal((await req('/api/logout', {})).status, 200)
  assert.equal((await req('/api/home')).status, 401)
})
test('simultaneous sign and reward claims credit once, including replay requests', async (t) => {
  const { client } = await fixture(t)
  const { act, req } = await client('fan')
  const many = (fn) => Promise.all(Array.from({ length: 15 }, (_, i) => fn(i)))
  const signs = await many((i) => act('sign', {}, 'intent-' + i))
  assert.equal(signs.filter((x) => x.status === 200).length, 1)
  assert.equal(signs.filter((x) => x.status === 409).length, 14)
  const ops = await client('ops')
  const task = (
    await ops.act('rule', {
      list: 'tasks',
      name: '首次签到',
      rule: 'sign',
      threshold: 1,
      reward: 1,
      limit: 2,
      repeat: false,
    })
  ).data
  const claims = await many(() => act('claim', { list: 'tasks', id: task.id }, 'identical'))
  assert.ok(claims.every((x) => x.status === 200 && x.data.amount === 1))
  assert.equal((await req('/api/circles/island-1/ledger')).data.total, 1)
  assert.equal((await act('claim', { list: 'tasks', id: task.id })).status, 409)
})
test('last seat in concurrent requests goes to one member', async (t) => {
  const { client } = await fixture(t)
  const { act } = await client('ops')
  const a = await act('event', {
    name: '聚会',
    start: Date.now() + 10000,
    end: Date.now() + 60000,
    capacity: 1,
  })
  const attendees = await Promise.all(['host', 'helper', 'fan', 'guest'].map(client))
  const results = await Promise.all(attendees.map((x) => x.act('register', { id: a.data.id })))
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409, 409, 409])
})
test('image validation and review gate, lookup, clipping ranges and hidden content', async (t) => {
  const { client } = await fixture(t)
  const fan = await client('fan'),
    ops = await client('ops'),
    guest = await client('guest')
  const file = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const pic = await fan.req('/api/images', file, { 'content-type': 'image/png' })
  assert.equal(pic.status, 200)
  assert.equal((await fan.req('/api/images', file, { 'content-type': 'image/jpeg' })).status, 415)
  const path = '/api/images/' + pic.data.id
  assert.equal((await guest.req(path)).status, 403)
  assert.equal((await guest.act('submit', { kind: 'post', body: '照片', media: pic.data.id })).status, 403)
  const sample = Buffer.alloc(100)
  sample.write('ftyp', 4)
  const clip = await fan.req('/api/clips', sample, { 'content-type': 'video/mp4' })
  assert.equal(clip.status, 200)
  const movie = '/api/clips/' + clip.data.id
  const post = await fan.act('submit', {
    kind: 'video',
    body: '公园',
    media: pic.data.id,
    attachment: clip.data.id,
  })
  assert.equal(post.status, 200)
  const id = post.data.id
  assert.equal((await guest.req(movie)).status, 403)
  assert.equal((await ops.act('moderate', { id, mode: 'publish' })).status, 200)
  assert.deepEqual((await guest.req(path)).data, file)
  const range = await guest.req(movie, undefined, { Range: 'bytes=4-7' })
  assert.equal(range.status, 206)
  assert.equal(range.data.toString(), 'ftyp')
  assert.equal(range.headers.get('content-range'), 'bytes 4-7/100')
  assert.equal((await guest.req(movie, undefined, { Range: 'bytes=105-120' })).status, 416)
  assert.equal((await ops.act('moderate', { id, mode: 'hide' })).status, 200)
  assert.equal((await guest.req(movie)).status, 403)
})
test('invalid data rejected, circle search and server-rendered share artwork available', async (t) => {
  const { client } = await fixture(t)
  const { req } = await client('guest')
  assert.equal((await req('/api/actions/constructor', {})).status, 404)
  assert.equal((await req('/api/actions/sign', Buffer.from('{'))).status, 400)
  assert.equal((await req('/api/circles?q=' + encodeURIComponent('海岸'))).data.length, 1)
  assert.equal((await req('/api/circles/island-7')).status, 403)
  assert.equal((await req('/api/circles/island-1/posts?limit=-1')).status, 400)
  const image = await req('/api/circles/island-1/poster')
  assert.equal(image.headers.get('content-type'), 'image/svg+xml')
  assert.match(image.data.toString(), /海岸放映厅/)
})
test('operator can edit products and schedules without exposing unpublished items', async (t) => {
  const { client } = await fixture(t)
  const { act } = await client('ops'),
    fan = await client('fan')
  const row = { title: '手册', price: 3500, list: 'goods', available: false }
  const product = await act('directory', row)
  const path = '/api/circles/island-1/goods'
  assert.equal((await fan.req(path)).data.total, 0)
  assert.equal((await fan.act('directory', row)).status, 403)
  const id = product.data.id
  await act('directory', { ...row, available: true, id })
  assert.equal((await fan.req(path)).data.items[0].price, 3500)
  await act('directory', { list: 'goods', remove: true, id })
  assert.equal((await fan.req(path)).data.total, 0)
  const meeting = await act('directory', { title: '线上交流', list: 'calendar', when: Date.now() + 86400000 })
  assert.equal((await fan.req('/api/circles/island-1/calendar?id=' + meeting.data.id)).data.title, '线上交流')
})

test('discovery and personal aggregation respect access and requested order', async (t) => {
  const { client } = await fixture(t)
  const guest = await client('guest')
  const list = await guest.req('/api/bundle?ids=island-3,island-7,island-1,island-3')
  assert.deepEqual(
    list.data.map((c) => c.id),
    ['island-3', 'island-1'],
  )
  const mine = (await guest.req('/api/me')).data
  assert.ok(mine.circles.every((c) => c.joined))
  const discovery = (await guest.req('/api/discover')).data
  assert.ok(discovery.recommended.every((c) => !c.joined && c.status === 'live'))
  assert.ok(discovery.hot[0].heat >= discovery.hot.at(-1).heat)
  assert.ok((await guest.req('/api/circles/island-1/daily')).data.some((day) => day.events.length))
  const a = (await guest.req('/api/circles/island-1/activities')).data.items[0]
  const path = '/api/circles/island-1/'
  assert.deepEqual((await guest.req(path + 'questions?id=' + a.id)).data, ['你的昵称'])
  assert.equal((await guest.req(path + 'roster?id=' + a.id)).status, 403)
  assert.equal((await guest.req(path + 'registration?id=' + a.id)).data, null)
})
test('invalid input and inactive sessions leave no side effects', async (t) => {
  const { client, db } = await fixture(t)
  const person = await client('fan')
  const n = db.list('reviews').length
  assert.equal(
    (await person.act('propose', { changes: [{ data: { name: '越权', entity: 'new' } }] })).status,
    403,
  )
  assert.equal(db.list('reviews').length, n)
  assert.equal(
    (await person.req('/api/images', Buffer.alloc(2 * 1024 * 1024 + 5), { 'content-type': 'image/png' }))
      .status,
    413,
  )
  assert.equal(db.one('SELECT COUNT(*) AS n FROM artwork').n, 0)
  assert.equal((await person.act('sign', { date: '2026-06-31' })).status, 400)
  assert.equal((await person.req('/api/circles/island-1/ledger')).data.total, 0)
  assert.equal((await person.req('/api/circles/island-1?period=unknown')).status, 400)
})
