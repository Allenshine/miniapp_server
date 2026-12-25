import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../store.mjs'
import { account, day, oneDay, makeCircle } from '../core.mjs'
import { perform, resources, dashboard, circleData } from '../service.mjs'
import { drain } from '../jobs.mjs'
const now = Date.parse('2026-06-10T22:00:00+08:00')
const circle = 'project'
function fixture(t) {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const row = makeCircle({ name: '远方来信', entity: 'artist-25' }, now, circle)
  row.members.push('fan', 'helper', 'guest')
  row.admins = ['helper']
  db.put('circles', row)
  const action = (user, op, data = {}, nonce, when = now) =>
    perform(db, account(user), op, { circle, ...data }, nonce, when)
  const view = (user = 'ops', when = now) => circleData(db, account(user), circle, when)
  return {
    db,
    action,
    view,
    ops: (...args) => action('ops', ...args),
    lead: (...args) => action('lead', ...args),
    fan: (...args) => action('fan', ...args),
  }
}
const error = (code) => (err) => err.status === code

test('batch approval is atomic and requires a separate reviewer', (t) => {
  const { ops, lead, fan, db, view } = fixture(t)
  const changes = [
    { circle, version: 1, data: { name: '新名称' } },
    { data: { name: '音乐之声', entity: 'music' } },
  ]
  assert.throws(() => fan('propose', { changes }), error(403))
  const r = ops('propose', { changes })
  assert.equal(view().name, '远方来信')
  assert.throws(() => ops('decide', { id: r.id, verdict: 'accepted' }), error(403))
  lead('decide', { id: r.id, verdict: 'accepted' })
  assert.equal(view().name, '新名称')
  assert.equal(view().version, 2)
  assert.equal(db.list('circles').length, 2)
  assert.throws(() => lead('decide', { id: r.id, verdict: 'accepted' }), error(409))
  assert.throws(() => ops('propose', { changes: [{ data: { name: '新名称', entity: 'other' } }] }), error(409))
  assert.throws(() => ops('propose', { changes: [{ data: { name: '新圈', entity: 'MUSIC' } }] }), error(409))
})
test('concurrent proposals use optimistic version checks and roll back the entire batch', (t) => {
  const { db, ops, lead, view } = fixture(t)
  const change = { circle, version: 1, data: { name: '春天' } }
  const a = ops('propose', { changes: [change] })
  const b = ops('propose', { changes: [{ data: { name: '不会出现', entity: 'q' } }, change] })
  lead('decide', { id: a.id, verdict: 'accepted' })
  assert.throws(() => lead('decide', { id: b.id, verdict: 'accepted' }), error(409))
  assert.equal(db.list('circles').length, 1)
  assert.equal(db.get('reviews', b.id).state, 'pending')
  ops('decide', { id: b.id, verdict: 'withdrawn' })
  assert.equal(view().version, 2)
})
test('rejection and audience visibility work in detail and index', (t) => {
  const { db, ops, lead, view } = fixture(t)
  const changes = [{ circle, version: 1, data: { status: 'limited', audience: ['guest'] } }]
  const r = ops('propose', { changes })
  assert.throws(() => lead('decide', { id: r.id, verdict: 'rejected' }), error(400))
  lead('decide', { id: r.id, verdict: 'rejected', note: '请补充说明' })
  assert.equal(view().status, 'live')
  lead('decide', { id: ops('propose', { changes }).id, verdict: 'accepted' })
  assert.equal(dashboard(db, account('fan'), now).circles.length, 0)
  assert.throws(() => view('fan'), error(403))
  assert.equal(view('guest').status, 'limited')
  assert.equal(dashboard(db, account('guest'), now).audit, undefined)
})
test('join, leave, grant and transfer preserve member invariants', (t) => {
  const { action, view, fan } = fixture(t)
  assert.throws(() => action('host', 'membership', { mode: 'leave' }), error(403))
  fan('membership', { mode: 'leave' })
  assert.throws(() => fan('sign'), error(403))
  fan('membership', { mode: 'join' })
  fan('membership', { mode: 'join' })
  assert.equal(view().memberCount, 4)
  assert.throws(() => fan('members', { mode: 'grant', user: 'guest' }), error(403))
  action('host', 'members', { mode: 'grant', user: 'fan' })
  assert.equal(view('fan').managing, true)
  action('host', 'members', { mode: 'revoke', user: 'fan' })
  action('host', 'members', { mode: 'transfer', user: 'fan' })
  assert.equal(view().owner, 'fan')
  assert.equal(view('host').managing, false)
})
test('sign, month cap, makeup ledger, duplicate handling and local day boundary', (t) => {
  const { ops, fan, view } = fixture(t)
  const task = ops('rule', {
    list: 'tasks',
    name: '签到礼',
    rule: 'sign',
    reward: 2,
    threshold: 1,
    limit: 1,
    repeat: true,
  })
  const claim = () => fan('claim', { id: task.id, list: 'tasks' })
  assert.throws(claim, error(409))
  const a = fan('sign', {}, 'once')
  assert.deepEqual(fan('sign', {}, 'once'), a)
  assert.throws(() => fan('sign', {}, 'other'), error(409))
  assert.throws(() => fan('sign', { date: day(now, -8) }), error(400))
  assert.throws(() => fan('sign', { date: '2026-02-31' }), error(400))
  assert.throws(() => fan('sign', { date: day(now, 1) }), error(400))
  assert.throws(() => fan('sign', { date: day(now, -1) }), error(409))
  assert.equal(claim().amount, 1)
  assert.equal(fan('sign', { date: day(now, -1) }).streak, 2)
  assert.throws(claim, error(409))
  assert.equal(view('fan').wallet.balance, 0)
  assert.equal(view('fan').wallet.ledger.length, 2)
  const later = now + 7200000
  assert.equal(fan('sign', {}, null, later).streak, 3)
  assert.equal(view('fan', later).wallet.monthDays, 3)
})
test('grant references, task rules, support and circle benefits are independently enforced', (t) => {
  const { lead, ops, fan, view } = fixture(t)
  const award = { user: 'fan', reference: 'one', amount: 2, reason: '纪念' }
  ops('award', award)
  assert.throws(() => ops('award', award), error(409))
  const task = ops('rule', { list: 'tasks', name: '同行', rule: 'support', reward: 1, threshold: 1 })
  const claim = () => fan('claim', { id: task.id, list: 'tasks' })
  assert.throws(claim, error(409))
  lead('supporter', { user: 'fan', active: true })
  claim()
  const benefit = ops('rule', { list: 'benefits', name: '热度奖励', reward: 1, threshold: 5 })
  const receive = () => fan('claim', { list: 'benefits', id: benefit.id })
  assert.throws(receive, error(409))
  fan('sign')
  receive()
  assert.throws(receive, error(409))
  assert.equal(view('fan').wallet.balance, 4)
})
test('medals unlock, can be worn and are removed consistently', (t) => {
  const { ops, fan, view } = fixture(t)
  const badge = view().badges[0]
  assert.throws(() => fan('wear', { id: badge.id }), error(403))
  fan('sign')
  assert.equal(view('fan').wallet.worn, badge.id)
  fan('wear', { id: null })
  fan('wear', { id: badge.id })
  ops('rule', { id: badge.id, list: 'badges', remove: true })
  assert.equal(view('fan').wallet.worn, null)
  assert.equal(view('fan').wallet.medals.length, 0)
})
test('separate moderation domains and lead override apply to posts and replies', (t) => {
  const { db, action, ops, fan, lead, view } = fixture(t)
  const e = fan('submit', { kind: 'video', body: '今天的作品' })
  assert.equal(view('guest').entries.length, 0)
  assert.throws(() => fan('moderate', { id: e.id, mode: 'publish' }), error(403))
  ops('moderate', { id: e.id, mode: 'publish' })
  const reply = action('guest', 'submit', { kind: 'comment', parent: e.id, body: '好看' })
  const op = (user, id, mode) => action(user, 'moderate', { id, mode })
  op('ops', e.id, 'pin')
  assert.throws(() => op('helper', e.id, 'unpin'), error(403))
  op('helper', reply.id, 'hide')
  assert.throws(() => op('ops', reply.id, 'show'), error(403))
  op('lead', reply.id, 'show')
  assert.equal(view('guest').entries.length, 2)
  drain(db, now)
  assert.ok(view('fan').inbox.some((m) => m.message.includes('好看')))
  fan('read')
  assert.equal(view('fan').unread, 0)
  op('ops', e.id, 'hide')
  assert.equal(view('guest').entries.length, 0)
  assert.throws(() => op('helper', e.id, 'show'), error(403))
})
test('moderation batch is all or nothing, keywords and timed mutes enforced', (t) => {
  const { ops, fan, action, view } = fixture(t)
  const e = fan('submit', { kind: 'post', body: '今天' })
  assert.throws(() => ops('batchModerate', { ids: [e.id, 'missing'], mode: 'publish' }), error(404))
  assert.equal(view().pending, 1)
  action('helper', 'vocabulary', { words: ['spam'] })
  ops('vocabulary', { words: ['广告'] })
  for (const body of ['SPAM', '广告']) assert.throws(() => fan('submit', { kind: 'post', body }), error(400))
  ops('punish', { user: 'fan', hours: 1, reason: '违反发帖规则' })
  assert.throws(() => fan('submit', { kind: 'video', body: '你好' }), error(403))
  assert.throws(() => action('helper', 'punish', { user: 'fan', hours: 0 }), error(403))
  fan('submit', { kind: 'post', body: '已解除' }, null, now + 3600000)
  assert.equal(view().pending, 2)
})
test('registration answers stay private, capacity and one-time attendance are checked', (t) => {
  const { ops, action, fan, view } = fixture(t)
  const { id } = ops('event', {
    name: '见面',
    start: now,
    end: now + oneDay,
    capacity: 1,
    review: true,
    fields: ['代号'],
  })
  const register = (user) => action(user, 'register', { id, answers: ['hello'] })
  const first = register('fan'),
    second = register('guest')
  assert.throws(() => register('fan'), error(409))
  assert.equal(view('guest').activities[0].registrations.length, 1)
  const approve = (r) => ops('auditRegistration', { id, registration: r.id, verdict: 'accepted' })
  approve(first)
  assert.throws(() => approve(second), error(409))
  const ticket = view('fan').activities[0].registrations[0].ticket
  assert.equal(view().activities[0].registrations[0].ticket, undefined)
  assert.throws(() => ops('attendance', { id, ticket: 'invalid' }), error(404))
  assert.throws(() => fan('attendance', { id, ticket }), error(403))
  ops('attendance', { id, ticket })
  assert.throws(() => ops('attendance', { id, ticket }), error(409))
  assert.throws(() => fan('register', { id, cancel: true }), error(409))
})
test('withdrawal frees capacity, cancellation blocks new registrations', (t) => {
  const { ops, action, fan, view } = fixture(t)
  const { id } = ops('event', { name: '交流', start: now, end: now + oneDay, capacity: 1 })
  fan('register', { id })
  assert.throws(() => action('guest', 'register', { id }), error(409))
  fan('register', { id, cancel: true })
  action('guest', 'register', { id })
  ops('event', { id, cancel: true })
  assert.equal(view('guest').activities[0].registrations[0].ticket, undefined)
  assert.throws(() => fan('register', { id }), error(400))
})
test('group binding requires review, subscriptions and sync reflect removal', (t) => {
  const { db, ops, action, fan, view } = fixture(t)
  const { id } = action('helper', 'group', { mode: 'bind', name: '讨论', ref: 'club-8' })
  assert.equal(view('fan').groups.length, 0)
  assert.throws(() => fan('group', { id, mode: 'follow' }), error(400))
  ops('group', { id, mode: 'approve' })
  fan('group', { id, mode: 'follow' })
  drain(db, now)
  assert.equal(view('fan').groups[0].syncedCount, 1)
  fan('group', { id, mode: 'unfollow' })
  ops('group', { id, mode: 'unbind' })
  assert.equal(view().groups.length, 0)
})
test('scheduled delivery survives restart and is not duplicated', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'case.sqlite')
  let db = new Store(path)
  db.put('circles', makeCircle({ name: '夏日', entity: 'q' }, now, circle))
  perform(db, account('ops'), 'announce', { circle, when: now + 100, text: '演出预告' }, null, now)
  drain(db, now)
  db.close()
  db = new Store(path)
  assert.equal(db.get('circles', circle).inbox.length, 0)
  drain(db, now + 100, true)
  drain(db, now + 100, true)
  assert.equal(db.get('circles', circle).inbox.filter((x) => x.message === '演出预告').length, 1)
  db.close()
})
test('event imports deduplicate and fail into a recoverable queue', (t) => {
  const { db, ops, lead, view } = fixture(t)
  const input = { source: 'song', sourceId: 'stream-1', body: '候鸟', user: 'fan' }
  const j = ops('ingest', input)
  assert.throws(() => ops('ingest', input), error(409))
  ops('vocabulary', { words: ['候鸟'] })
  drain(db, now)
  drain(db, now + 2000)
  drain(db, now + 6000)
  assert.equal(db.get('jobs', j.id).status, 'failed')
  assert.equal(view().entries.length, 0)
  ops('vocabulary', { words: [] })
  lead('retry', { id: j.id })
  drain(db, now)
  assert.equal(view().entries.length, 1)
  assert.equal(db.get('jobs', j.id).status, 'done')
})
test('published feed, likes, user history, news, pagination and rankings', (t) => {
  const { db, ops, fan, view } = fixture(t)
  const e = ops('submit', { kind: 'news', title: '月刊', body: '第一期' })
  const data = { id: e.id, active: true }
  fan('react', data, 'z')
  assert.throws(() => fan('react', { ...data, active: false }, 'z'), error(409))
  assert.equal(view('fan').entries[0].likes, 1)
  ops('submit', { kind: 'appearance', body: '你好' })
  const query = (k, q = '') => resources(db, account('fan'), circle, k, new URLSearchParams(q), now)
  assert.equal(query('news', 'limit=1').next, 1)
  assert.equal(query('news', 'id=' + e.id).body, '第一期')
  assert.equal(query('personal', 'user=ops').total, 2)
  fan('sign')
  assert.equal(query('rank', 'period=week').items[0].user, 'fan')
  assert.throws(() => query('moderation'), error(404))
})

test('monthly cap resets, repeated tasks count distinct days and balance remains consistent', (t) => {
  const { ops, fan, view } = fixture(t)
  const task = ops('rule', {
    list: 'tasks',
    name: '每天',
    rule: 'sign',
    repeat: true,
    threshold: 1,
    reward: 2,
    limit: 3,
  })
  const claim = (when) => fan('claim', { list: 'tasks', id: task.id }, null, when)
  fan('sign')
  assert.equal(claim(now).amount, 2)
  assert.throws(() => claim(now), error(409))
  fan('sign', {}, null, now + oneDay)
  assert.equal(claim(now + oneDay).amount, 1)
  fan('sign', {}, null, now + 2 * oneDay)
  assert.throws(() => claim(now + 2 * oneDay), error(409))
  const july = now + 21 * oneDay
  assert.throws(() => claim(july), error(409))
  fan('sign', {}, null, july)
  assert.equal(claim(july).amount, 2)
  assert.equal(view('fan', july).wallet.balance, 5)
})
test('batch review, rejection, filtering, imports and group rename delivery', (t) => {
  const { ops, fan, db, view } = fixture(t)
  const first = fan('submit', { kind: 'video', body: '片段一' })
  const other = fan('submit', { kind: 'video', body: '片段二' })
  ops('batchModerate', { mode: 'publish', ids: [first.id, other.id] })
  const third = fan('submit', { kind: 'video', body: '片段三' })
  ops('moderate', { mode: 'reject', id: third.id, reason: '重复' })
  assert.equal(view('guest').entries.length, 2)
  const group = ops('group', { mode: 'bind', name: '原来', ref: 'remote-1' })
  ops('ingest', { source: 'group', group: group.id, sourceId: 'ev-2', body: '新群名', user: 'host' })
  ops('ingest', { source: 'reply', parent: first.id, sourceId: 'ev-3', body: '精彩', user: 'helper' })
  drain(db, now)
  assert.equal(view('guest').groups[0].name, '新群名')
  assert.equal(view('guest').stats.comments, 1)
  assert.equal(view('guest').stats.videos, 2)
  assert.ok(view('fan').inbox.some((v) => v.message.includes('精彩')))
})
