import { once } from 'node:events'
import assert from 'node:assert/strict'
import { Store } from '../store.mjs'
import { serverFor } from '../http.mjs'
import { seed } from '../demo.mjs'
import { startPeers } from '../runtime.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
test('all advertised write actions complete over HTTP on independent processes', async () => {
  const path = mkdtempSync(join(tmpdir(), 'orbit-actions-'))
  const db = new Store(join(path, 'data.sqlite'))
  db.migrate()
  seed(db)
  const mesh = await startPeers(db.source, { manual: true })
  const app = serverFor(db, mesh)
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = 'http://127.0.0.1:' + app.address().port + '/api/'
  const cookies = {},
    called = new Set()
  async function req(who, path, data) {
    if (!cookies[who]) {
      const r = await fetch(base + 'login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ user: who }),
      })
      cookies[who] = r.headers.get('set-cookie').split(';')[0]
    }
    const r = await fetch(base + path, {
      method: data ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', cookie: cookies[who] },
      body: JSON.stringify(data),
    })
    const value = await r.json()
    assert.equal(r.status, 200, path + JSON.stringify(value).slice(0, 100))
    if (path.startsWith('actions/')) called.add(path.slice(8))
    return value
  }
  const circle = 'island-1'
  const run =
    (who) =>
    (op, data = {}) =>
      req(who, 'actions/' + op, { circle, ...data })
  const ops = run('ops'),
    lead = run('lead'),
    host = run('host'),
    fan = run('fan')
  const detail = () => req('fan', 'circles/' + circle)
  try {
    const actions = await req('ops', 'actions')
    const review = await ops('propose', { changes: [{ circle, version: 1, data: { name: '青山' } }] })
    await lead('decide', { id: review.id, verdict: 'accepted' })
    assert.equal((await detail()).name, '青山')
    await host('fanTitle', { name: '听友' })
    assert.equal((await detail()).fanName, '听友')
    await fan('membership', { mode: 'join' })
    await host('members', { mode: 'grant', user: 'guest' })
    await ops('punish', { user: 'fan', hours: 1, reason: '社区规则' })
    await ops('punish', { user: 'fan', hours: 0 })
    await lead('supporter', { user: 'fan', active: true })
    await ops('directory', { list: 'goods', price: 200, title: '纪念卡' })
    await ops('announce', { text: '晚安' })
    await ops('award', { user: 'fan', amount: 1, reference: 'daily', reason: '福利' })
    await fan('sign')
    const rule = await ops('rule', {
      list: 'tasks',
      name: '支持奖励',
      rule: 'support',
      threshold: 1,
      reward: 1,
    })
    await fan('claim', { list: 'tasks', id: rule.id })
    await fan('wear', { id: (await detail()).badges[0].id })
    const post = await fan('submit', { kind: 'post', body: '留言' })
    await ops('batchModerate', { ids: [post.id], mode: 'publish' })
    await host('moderate', { mode: 'pin', id: post.id })
    await fan('react', { id: post.id, active: true })
    await ops('group', { mode: 'bind', name: '圈内群', ref: 'chat1' })
    const now = Date.now()
    const evt = await ops('event', {
      name: '开场',
      capacity: 2,
      start: now + 600,
      end: now + 3600000,
      review: true,
    })
    const reg = await fan('register', { id: evt.id })
    await ops('auditRegistration', { id: evt.id, registration: reg.id, verdict: 'accepted' })
    const { ticket } = await fan('ticket', { id: evt.id })
    await new Promise((done) => setTimeout(done, 660))
    await host('attendance', { id: evt.id, ticket })
    const inbound = await ops('ingest', { sourceId: 'x', source: 'song', user: 'fan', body: '临时禁词' })
    await ops('vocabulary', { words: ['临时禁词'] })
    for (const n of [0, 3000, 8000])
      await mesh.call('bridge', { uid: 'lead', kind: 'drain', now: Date.now() + n }, 'test' + n)
    assert.equal(db.get('jobs', inbound.id).status, 'failed')
    await ops('vocabulary', { words: [] })
    await lead('retry', { id: inbound.id })
    await req('lead', 'drain', {})
    const approval = await ops('propose', {
      changes: [{ circle, version: (await detail()).version, data: { bio: '不同的风景' } }],
    })
    await lead('callback', {
      id: approval.id,
      instance: approval.instance,
      task: approval.task,
      verdict: 'accepted',
      delivery: 'delivery-one',
    })
    await fan('joinSign')
    const campaign = await ops('campaign', {
      title: '签到有礼',
      goal: 'sign',
      start: now - 100000,
      end: now + 500000,
      capacity: 2,
      reward: 1,
    })
    await fan('redeem', campaign)
    await ops('placement', { kind: 'live', title: '开场', start: now - 100000, end: now + 500000 })
    await ops('entity', { id: 'demo-01', type: '音乐人', name: '乔平' })
    await ops('link', { id: 'demo-01', active: true })
    await ops('receive', { entity: 'demo-01', sourceId: 'evt-100', source: 'song', user: 'fan', body: '微风' })
    await ops('curate', { items: [post.id], until: now + 500000 })
    await ops('candidates', { items: [{ kind: 'news', title: '星空', body: '新年计划', reference: 'hello' }] })
    await lead('rebuild', { ids: [circle] })
    await lead('reconcile', { rows: [{ circle, user: 'fan', signs: ['2020-01-01'] }], apply: true })
    await host('switches', { key: 'posting', enabled: false })
    await ops('restrict', { user: 'fan', active: true, reason: '演示' })
    await lead('restrict', { user: 'fan', active: false })
    const slot = await ops('directory', { list: 'calendar', title: '活动倒计时', when: now + 500000 })
    await fan('reserve', { id: slot.id, active: true })
    await req('lead', 'drain', {})
    const before = await detail()
    assert(before.inbox.some((v) => v.message.includes('活动倒计时')))
    assert((await req('fan', 'circles/' + circle + '/overview')).live.some((v) => v.title === '开场'))
    await fan('rotate')
    await lead('migrateCredits', {
      rows: [{ circle, user: 'fan', amount: 1, reference: 'credit-1', date: '2022-01-01' }],
      apply: true,
    })
    await lead('cleanup', { ids: [circle], apply: true })
    await fan('read')
    assert.equal((await detail()).unread, 0)
    assert.equal(db.get('jobs', inbound.id).status, 'done')
    assert.deepEqual([...called].sort(), actions.sort())
    console.log('HTTP commands verified', actions.length)
  } finally {
    await new Promise((resolve) => app.close(resolve))
    await mesh.close()
    db.close()
    rmSync(path, { recursive: true, force: true })
  }
})
