import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import { serverFor } from '../http.mjs'
import { Store } from '../store.mjs'
import { seed } from '../demo.mjs'
import { startPeers } from '../runtime.mjs'
import { roles } from '../routes.mjs'
import { day, id } from '../core.mjs'

const dir = mkdtempSync(join(tmpdir(), 'orbit-ipc-'))
const db = new Store(join(dir, 'cluster.db'))
let mesh, server, base
const cookies = {}
async function send(user, path, data, headers = {}) {
  const response = await fetch(base + '/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      cookie: cookies[user] ?? '',
      ...(Buffer.isBuffer(data) ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
  })
  const cookie = response.headers.get('set-cookie')
  if (cookie) cookies[user] = cookie.split(';')[0]
  const body = response.headers.get('content-type').includes('json')
    ? await response.json()
    : await response.text()
  return { status: response.status, body, trace: response.headers.get('x-trace-id') }
}
async function req(user, path, data, expected = 200, headers) {
  const result = await send(user, path, data, headers)
  assert.equal(result.status, expected, path + ' ' + JSON.stringify(result.body).slice(0, 250))
  return result.body
}
function write(user, op, p, expected = 200) {
  return req(user, 'actions/' + op, { circle: 'island-1', ...p }, expected)
}
const spans = async (trace) => (await req('lead', 'system?trace=' + trace)).spans
before(async () => {
  db.migrate()
  seed(db)
  mesh = await startPeers(db.source, { manual: true })
  server = serverFor(db, mesh)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
  for (const user of ['ops', 'lead', 'fan', 'helper', 'host', 'guest']) await req(user, 'login', { user })
})
after(async () => {
  if (server) await new Promise((done) => server.close(done))
  await mesh?.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('distinct workers, staff-only observability and five-way fan-out', async () => {
  const state = await req('ops', 'system')
  assert.equal(new Set(state.services.map((v) => v.pid)).size, roles.length + 1)
  assert(state.services.every((v) => v.ready))
  await req('fan', 'system', undefined, 403)
  const detail = await send('fan', 'circles/island-1')
  const trace = await spans(detail.trace)
  assert.deepEqual(trace.map((v) => v.service).sort(), [
    'activities',
    'catalog',
    'club',
    'discussion',
    'gateway',
    'groups',
  ])
  assert.equal(new Set(trace.map((v) => v.pid)).size, 6)
  assert.equal(trace.find((v) => v.service === 'club').caller, 'gateway')
})
test('approval callback validates identity and task and commits once across services', async () => {
  const proposal = await write('ops', 'propose', {
    changes: [{ circle: 'island-2', version: 1, data: { bio: '新一季' } }],
  })
  const body = {
    id: proposal.id,
    instance: proposal.instance,
    task: proposal.task,
    verdict: 'accepted',
    delivery: id(),
  }
  await write('ops', 'callback', body, 403)
  await write('lead', 'callback', { ...body, task: 'wrong' }, 409)
  const res = await send('lead', 'actions/callback', body)
  assert.equal(res.status, 200)
  assert.deepEqual(
    (await spans(res.trace)).map((v) => v.service),
    ['catalog', 'approval', 'operations'],
  )
  assert.deepEqual(await req('lead', 'actions/callback', body), res.body)
  await req('lead', 'actions/callback', { ...body, verdict: 'rejected' }, 409)
  assert.equal((await req('fan', 'circles/island-2')).version, 2)
  assert.equal(db.one('SELECT count(*) AS n FROM callbacks').n, 1)
})
test('membership + sign, concurrent requests and eligibility-checked campaign stock', async () => {
  const circle = 'island-2'
  const joined = await write('guest', 'joinSign', { circle })
  assert.equal(joined.alreadySigned, false)
  assert.equal((await write('guest', 'joinSign', { circle })).alreadySigned, true)
  const now = Date.now()
  const campaign = await write('ops', 'campaign', {
    title: '晨间签到',
    goal: 'sign',
    threshold: 1,
    reward: 2,
    capacity: 1,
    start: now - 30000,
    end: now + 60000,
  })
  await write('fan', 'sign', {})
  const results = await Promise.all(
    ['fan', 'host', 'fan', 'host'].map((uid) =>
      send(uid, 'actions/redeem', { circle: 'island-1', id: campaign.id }),
    ),
  )
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409])
  await write('ops', 'campaign', { id: campaign.id, disabled: true })
  assert.equal((await req('fan', 'circles/island-1/campaigns')).total, 0)
})
test('moderated multi-source feed rechecks old cursors and excludes removed content', async () => {
  const refs = await write('ops', 'candidates', {
    items: [1, 2, 3].map((n) => ({ kind: 'video', body: '片段' + n, reference: 'v' + n })),
  })
  const again = await write('ops', 'candidates', { items: [{ kind: 'video', body: '片段1', reference: 'v1' }] })
  assert.equal(again[0].created, false)
  await write('ops', 'curate', { items: refs.map((v) => v.id), until: Date.now() + 60000 })
  const first = await req('fan', 'circles/island-1/feed?limit=1')
  assert.equal(first.source, 'editor')
  assert.equal(first.items[0].data.id, refs[0].id)
  const url = 'circles/island-1/feed?cursor=' + first.next
  await req('guest', url, undefined, 410)
  await write('helper', 'moderate', { id: refs[1].id, mode: 'hide' })
  const rest = await req('fan', url)
  assert(!rest.items.some((v) => [refs[0].id, refs[1].id].includes(v.data.id)))
  assert(rest.items.some((v) => v.type === 'activity' && !v.data.registrations))
  assert(rest.items.some((v) => v.type === 'group'))
  assert.equal((await req('guest', 'videos?ids=island-7,island-1,island-1'))[0].items.length, 2)
  db.run('UPDATE snapshots SET expires=0')
  await req('fan', url, undefined, 410)
})
test('comment gateway routes writes, durable workers fan out by trace, no redelivery', async () => {
  const root = (await req('fan', 'circles/island-1/posts')).items.find((v) => v.user === 'host')
  const reply = await send('fan', 'actions/submit', {
    circle: 'island-1',
    kind: 'comment',
    parent: root.id,
    body: '值得再看',
  })
  assert.equal(reply.status, 200)
  const trace = await spans(reply.trace)
  assert.deepEqual(
    trace.map((v) => v.service),
    ['discussion', 'conversation'],
  )
  const before = (await req('host', 'circles/island-1/inbox')).total
  await req('lead', 'drain', {})
  const extra = await spans(reply.trace)
  assert(extra.some((v) => v.service === 'sorter' && v.method === 'rank'))
  assert(extra.some((v) => v.service === 'delivery' && v.method === 'reply'))
  assert(extra.some((v) => v.service === 'rewards' && v.method === 'recognize'))
  const inbox = await req('host', 'circles/island-1/inbox')
  assert(inbox.total > before)
  assert.equal(inbox.items.filter((v) => v.message.includes('值得再看')).length, 1)
  assert.equal((await req('lead', 'drain', {})).count, 0)
  assert((await req('fan', 'circles/island-1/feed')).version > 0)
})
test('entity fan-out and rebuild refresh search projections with no private data', async () => {
  const entity = 'record-09'
  await write('ops', 'entity', { id: entity, name: '北方唱片', type: '团体' })
  for (const circle of ['island-1', 'island-2'])
    await write('ops', 'link', { id: entity, active: true, circle })
  const payload = { source: 'song', user: 'fan', body: '木吉他', sourceId: 'stream-10', entity }
  const out = await write('ops', 'receive', payload)
  assert.equal(out.jobs.length, 2)
  assert.deepEqual(await write('ops', 'receive', payload), out)
  await write('ops', 'receive', { ...payload, body: '不同' }, 409)
  await write('ops', 'rebuild', { ids: ['island-1'] }, 403)
  await write('lead', 'rebuild', { ids: ['island-1'] })
  await req('lead', 'drain', {})
  assert.equal((await req('ops', 'entities?q=record'))[0].circles.length, 2)
  await req('guest', 'entities', undefined, 403)
  assert.equal((await req('fan', 'search?q=record-09')).length, 2)
  for (const job of out.jobs) assert.equal(db.get('jobs', job.id).status, 'done')
})
test('activity field choices, private QR and one-use ticket rotation', async () => {
  const start = Date.now() + 400
  const event = await write('host', 'event', {
    name: '一日放映',
    start,
    end: start + 90000,
    capacity: 3,
    fields: ['场次'],
    options: [['早场', '午场']],
  })
  const choice = { id: event.id, answers: ['早场'] }
  await write('fan', 'register', { ...choice, answers: ['夜场'] }, 400)
  const response = await send('fan', 'actions/register', { ...choice, circle: 'island-1' })
  assert.deepEqual(
    (await spans(response.trace)).map((v) => v.service),
    ['activities', 'club', 'gateway'],
  )
  const path = 'circles/island-1/pass?id=' + event.id
  await req('guest', path, undefined, 403)
  assert.match(await req('fan', path), /^<svg/)
  const original = await req('fan', 'circles/island-1/registration?id=' + event.id)
  const fresh = await write('fan', 'ticket', event)
  await sleep(Math.max(0, start - Date.now() + 20))
  await write('helper', 'attendance', { id: event.id, ticket: original.ticket }, 404)
  await write('helper', 'attendance', { id: event.id, ticket: fresh.ticket })
  await write('helper', 'attendance', { id: event.id, ticket: fresh.ticket }, 409)
  await req('fan', path, undefined, 403)
})
test('upload grants bind type, account and one successful use', async () => {
  const grant = await req('fan', 'uploads', { purpose: 'image' })
  const headers = { 'x-upload-key': grant.key, 'content-type': 'image/png' }
  const image = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(30)])
  await req('guest', 'images', image, 403, headers)
  await req('fan', 'images', image, 200, headers)
  await req('fan', 'images', image, 403, headers)
})
test('backfill supports preview, authorized apply and zero-diff replay', async () => {
  const rows = [{ circle: 'island-3', user: 'guest', signs: [day(Date.now(), -44)] }]
  await write('ops', 'reconcile', { rows, apply: true }, 403)
  const preview = await write('lead', 'reconcile', { rows })
  assert.equal(preview.applied, false)
  const run = await write('lead', 'reconcile', { rows, apply: true })
  assert.deepEqual(run.rows, preview.rows)
  assert.deepEqual((await write('lead', 'reconcile', { rows })).rows[0].missing, [])
})
test('worker replacement recovers queued work from disk', async () => {
  const job = await write('ops', 'ingest', {
    source: 'song',
    sourceId: id(),
    body: '重启后的歌曲',
    user: 'fan',
  })
  const old = mesh.info().find((v) => v.role === 'bridge')
  process.kill(old.pid, 'SIGTERM')
  for (let i = 0; i < 100; i++) {
    await sleep(50)
    const next = mesh.info().find((v) => v.role === 'bridge')
    if (next.ready && next.pid !== old.pid) break
  }
  const next = mesh.info().find((v) => v.role === 'bridge')
  assert(next.ready && next.pid !== old.pid)
  await req('lead', 'drain', {})
  assert.equal(db.get('jobs', job.id).status, 'done')
})
test('restricted users cannot read by URL or discovery and reinstatement keeps an audit history', async () => {
  const p = { user: 'guest', active: true, reason: '暂时限制' }
  await write('lead', 'restrict', p)
  const list = await req('guest', 'circles')
  assert(!list.some((v) => v.id === 'island-1'))
  await req('guest', 'circles/island-1/feed', undefined, 403)
  await write('host', 'restrict', { ...p, active: false }, 403)
  await write('lead', 'restrict', { ...p, active: false })
  const history = await req('helper', 'circles/island-1/history')
  assert.deepEqual(
    history.items.slice(0, 2).map((v) => v.mode),
    ['restore', 'block'],
  )
  await req('guest', 'circles/island-1/history', undefined, 404)
  await req('guest', 'circles/island-1')
})
test('comment switches, monthly data, statistics and single-service reads', async () => {
  await write('host', 'switches', { key: 'commenting', enabled: false })
  await write('fan', 'submit', { kind: 'comment', body: '评论', parent: 'invalid' }, 403)
  const month = await req('fan', 'circles/island-1/month?month=2024-02')
  assert.equal(month.length, 29)
  const stats = await req('fan', 'circles/island-1/metrics')
  assert.equal(stats.user, 'fan')
  await req('fan', 'circles/island-1/metrics?user=guest', undefined, 403)
  const res = await send('fan', 'circles/island-1/discussion')
  assert.deepEqual(
    (await spans(res.trace)).map((v) => v.service),
    ['discussion', 'conversation'],
  )
})
test('timed cards, audience changes and stale scheduled reminders are rechecked', async () => {
  const now = Date.now()
  const p = await write('ops', 'placement', {
    kind: 'live',
    title: '一起看星星',
    start: now,
    end: now + 360000,
    audience: 'supporters',
  })
  const feed = () => req('fan', 'circles/island-1/feed')
  assert(!(await feed()).items.some((v) => v.data.id === p.id))
  await write('lead', 'supporter', { user: 'fan', active: true })
  assert((await feed()).items.some((v) => v.data.id === p.id))
  await write('ops', 'placement', { id: p.id, disabled: true })
  assert(!(await feed()).items.some((v) => v.data.id === p.id))
  const slot = await write('ops', 'directory', { list: 'calendar', title: '太阳升起', when: now + 60000 })
  await write('fan', 'reserve', { id: slot.id, active: true })
  await write('fan', 'reserve', { id: slot.id, active: false })
  await req('lead', 'drain', {})
  assert(!(await req('fan', 'circles/island-1/inbox')).items.some((v) => v.message.includes('太阳升起')))
})
test('legacy document migration preserves wallets and is safe to run twice', () => {
  const old = new Store(':memory:')
  try {
    const c = db.get('circles', 'island-1')
    old.run('INSERT INTO circles VALUES(?,?)', c.id, JSON.stringify(c))
    old.run('INSERT INTO reviews VALUES(?,?)', 'pending', JSON.stringify({ id: 'pending', state: 'pending' }))
    old.migrate()
    const review = old.get('reviews', 'pending')
    assert(review.instance && review.task)
    old.migrate()
    assert.deepEqual(old.get('circles', c.id), c)
    assert.deepEqual(old.get('reviews', 'pending'), review)
    assert.equal(old.one('PRAGMA integrity_check').integrity_check, 'ok')
  } finally {
    old.close()
  }
})
test('registration materials stay private, including during review and after withdrawal', async () => {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(60)])
  const upload = await req('fan', 'images', bytes, 200, { 'content-type': 'image/png' })
  const now = Date.now()
  const event = await write('host', 'event', {
    name: '报名附图',
    capacity: 10,
    material: 'image',
    start: now + 900000,
    end: now + 3600000,
    review: true,
  })
  await write('fan', 'register', event, 400)
  await write('fan', 'register', { ...event, material: upload.id })
  assert.equal((await send('guest', 'images/' + upload.id)).status, 403)
  assert.equal((await send('helper', 'images/' + upload.id)).status, 200)
  await req('lead', 'drain', {})
  assert((await req('host', 'circles/island-1/inbox')).items.some((v) => v.message.includes('报名附图')))
  await write('fan', 'register', { ...event, cancel: true })
  assert.equal((await send('helper', 'images/' + upload.id)).status, 403)
})
test('discovery combines period chart and visible banners across distinct services', async () => {
  const now = Date.now()
  await write('ops', 'placement', { kind: 'banner', title: '观影日', start: now, end: now + 30000 })
  const res = await send('guest', 'highlights?period=month')
  assert.equal(res.body.period, 'month')
  assert.equal(res.body.banners[0].title, '观影日')
  assert(!res.body.leaders.some((c) => ['island-5', 'island-7'].includes(c.id)))
  assert.deepEqual((await spans(res.trace)).map((v) => v.service).sort(), ['catalog', 'club', 'gateway'])
  await req('fan', 'board?period=future', undefined, 400)
})

test('approval preview, multi-circle configuration and program bindings survive full readback', async () => {
  const circle = 'island-4'
  const old = await req('ops', 'circles/' + circle)
  const task = old.tasks[0].id
  const program = { key: 'sub-41', name: '合影社', status: 'live', entities: [old.entity], tasks: [task] }
  const policy = { hideAdmins: true, exposure: 100, prefix: 3, monthlyCap: 1 }
  const changes = [
    { circle, version: old.version, data: { programs: [program], policy } },
    { circle: 'island-3', version: 1, data: { window: 12 } },
  ]
  const length = (await req('ops', 'home')).reviews.length
  const preview = await write('ops', 'propose', { changes, preview: true })
  assert.equal(preview.changes.length, 2)
  assert.equal((await req('ops', 'home')).reviews.length, length)
  const proposal = await write('ops', 'propose', { changes })
  await write('lead', 'decide', { id: proposal.id, verdict: 'accepted' })
  assert.equal((await req('fan', 'circles/island-3')).window, 12)
  const fan = await req('fan', 'circles/' + circle)
  assert.equal(fan.programs[0].name, program.name)
  assert.equal(fan.programs[0].entities, undefined)
  assert.deepEqual(fan.admins, [])
  assert.equal(fan.members.find((v) => v.user === 'helper').role, '成员')
  assert((await req('host', 'circles/' + circle)).admins.includes('helper'))
  await write('ops', 'rule', { circle, list: 'tasks', id: task, remove: true }, 409)
  await write(
    'ops',
    'propose',
    {
      changes: [
        { circle, version: old.version + 1, data: { programs: [{ ...program, entities: ['missing'] }] } },
      ],
    },
    409,
  )
  await req('lead', 'drain', {})
  const inbox = await req('host', 'circles/' + circle + '/inbox')
  assert.equal(inbox.items.filter((v) => v.message.includes('审核生效')).length, 1)
})

test('interests affect ordering only with opt-in, hidden candidates disappear, pinned preview stays public', async () => {
  const circle = 'island-4'
  const items = ['月球漫步', '月球相片', '春日'].map((body, i) => ({
    kind: 'post',
    reference: 'spring-' + i,
    body,
  }))
  const [first, second, last] = await write('ops', 'candidates', { circle, items })
  await write('fan', 'react', { circle, id: first.id, active: true })
  const data = await req('fan', 'circles/' + circle + '/feed')
  assert.equal(data.source, 'affinity')
  assert.equal(data.items[0].data.id, second.id)
  await write('host', 'moderate', { circle, mode: 'pin', id: last.id })
  assert.equal((await req('fan', 'circles/' + circle + '/pinned')).items[0].id, last.id)
  await write('host', 'moderate', { circle, mode: 'hide', id: last.id })
  assert.equal((await req('fan', 'circles/' + circle + '/pinned')).total, 0)
})

test('monthly task pool caps multiple awards independently of an ordinary manual credit', async () => {
  const circle = 'island-4'
  const reward = await write('ops', 'rule', {
    circle,
    list: 'tasks',
    name: '支持计划',
    rule: 'support',
    reward: 4,
    threshold: 1,
  })
  await write('lead', 'supporter', { circle, user: 'fan', active: true })
  const r = await write('fan', 'claim', { circle, list: 'tasks', id: reward.id })
  assert.equal(r.amount, 1)
  await write('fan', 'sign', { circle })
  const original = (await req('fan', 'circles/' + circle)).tasks[0]
  await write('fan', 'claim', { circle, list: 'tasks', id: original.id }, 409)
})

test('identity refresh is atomic, replay safe and invalidates stale references', async () => {
  const headers = { 'idempotency-key': 'alias-refresh' }
  const [a] = await req('fan', 'actions/rotate', {}, 200, headers)
  assert.equal((await req('fan', 'actions/rotate', {}, 200, headers))[0].alias, a.alias)
  await write('fan', 'rotate', { users: ['guest'] }, 403)
  await req('guest', 'identity?alias=' + a.alias, undefined, 403)
  const [b] = await write('lead', 'rotate', { users: ['fan'] })
  assert.equal(b.version, a.version + 1)
  assert.equal((await req('fan', 'identity')).alias, b.alias)
  await req('lead', 'identity?alias=' + a.alias, undefined, 404)
  assert.equal((await req('ops', 'identity?alias=' + b.alias)).uid, 'fan')
})

test('credit preview, conflict rollback, filtered history and scoped maintenance', async () => {
  const row = { circle: 'island-1', user: 'fan', date: '2021-05-12', amount: 2, reference: 'card01' }
  await write('ops', 'migrateCredits', { rows: [row] }, 403)
  assert.equal((await write('lead', 'migrateCredits', { rows: [row] })).changes.length, 1)
  await write('lead', 'migrateCredits', { rows: [row], apply: true })
  await write(
    'lead',
    'migrateCredits',
    {
      rows: [
        { ...row, reference: 'card02' },
        { ...row, amount: 3 },
      ],
      apply: true,
    },
    409,
  )
  assert.equal((await write('lead', 'migrateCredits', { rows: [row] })).changes.length, 0)
  const ledger = await req('fan', 'circles/island-1/ledger?direction=credit&month=2021-05')
  assert.equal(ledger.total, 1)
  assert.equal(ledger.items[0].reference, 'card01')
  assert.equal((await req('fan', 'circles/island-1/ledger?direction=debit&month=2021-05')).total, 0)
  const error = await send('fan', 'actions/cleanup', { ids: ['island-1'] })
  assert.equal(error.body.code, 'DENIED')
  assert.equal(error.body.trace, error.trace)
  assert.equal((await write('lead', 'cleanup', { ids: ['island-1'] }))[0].expired, 0)
})
test('catch-up scheduling is deduplicated and rank versions never regress after retention', async () => {
  const start = Date.now()
  db.run("INSERT OR REPLACE INTO checkpoints VALUES('schedule',?)", start - 8 * 86400000)
  const key = 'island-3'
  const last = db.get('circles', key).rankVersion ?? 0
  db.run('DELETE FROM ranking WHERE circle=?', key)
  await write('lead', 'rebuild', { ids: [key] })
  await req('lead', 'drain', {})
  assert(db.get('circles', key).rankVersion > last)
  const repairs = () => db.list('jobs').filter((v) => v.id.startsWith(key + '-repair-'))
  assert.equal(repairs().length, 1)
  await req('lead', 'drain', {})
  assert.equal(repairs().length, 1)
  assert.equal(repairs()[0].status, 'done')
})
