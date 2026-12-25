import {
  can,
  check,
  manager,
  asset,
  str,
  num,
  id,
  strings,
  choose,
  notify,
  requireMember,
  score,
  find,
} from './core.mjs'

export const filled = (a) => a.registrations.filter((r) => r.state === 'accepted').length
function event({ c, u, p, now, db }) {
  can(manager(c, u))
  const old = p.id ? find(c.activities, p.id) : null
  if (old) {
    check(!old.cancelled && now < old.end, '活动已结束')
    if (p.cancel === true) {
      old.cancelled = now
      for (const r of old.registrations) notify(c, r.user, '活动「' + old.name + '」已取消', now)
      return
    }
  }
  const start = num(p.start, old ? 0 : now, 8640000000000000)
  const end = num(p.end, Math.max(now, start) + 1, 8640000000000000)
  const deadline = num(p.deadline ?? end, 0, end)
  const cover = str(p.cover ?? '', 32, 0)
  if (cover) asset(db, cover, u, 'image')
  const data = {
    name: str(p.name, 64),
    description: str(p.description ?? '', 500, 0),
    start,
    end,
    deadline,
    capacity: num(p.capacity, 1, 50000),
    fields: strings(p.fields ?? [], 10),
    review: p.review === true,
    venue: str(p.venue ?? '', 70, 0),
    cover,
  }
  data.material = choose(p.material ?? old?.material ?? 'none', ['none', 'image', 'video', 'audio'])
  if (old?.registrations.length) check((old.material ?? 'none') === data.material, '已有报名，不能修改附件要求')
  const options = p.options ?? old?.options ?? []
  check(Array.isArray(options) && options.length <= data.fields.length, '请检查报名选项数量')
  data.options = options.map((v) => strings(v, 30, 80))
  if (old) {
    if (old.registrations.length)
      check(JSON.stringify(old.options ?? []) === JSON.stringify(data.options), '已有报名，不能修改报名选项')
    check(data.capacity >= filled(old), '名额少于已通过人数', 409)
    if (old.registrations.length)
      check(JSON.stringify(data.fields) === JSON.stringify(old.fields), '已有报名，不能修改报名表字段')
    Object.assign(old, data)
    enqueueEvent(db, c, old, now)
    return { id: old.id }
  }
  const a = { id: id(), creator: u.id, ...data, registrations: [], cancelled: null }
  c.activities.push(a)
  enqueueEvent(db, c, a, now)
  return { id: a.id }
}
export function enqueueEvent(db, c, a, now) {
  if (a.cancelled || a.end <= now) return
  db.enqueue(
    c.id,
    'opening',
    { event: a.id, start: a.start },
    Math.max(now, a.start - 1800000),
    'opening-' + a.id + '-' + a.start,
  )
}
export function registrationView(a, uid, owner) {
  const registrations = a.registrations
    .filter((v) => owner || v.user === uid)
    .map((v) => {
      const { ticket, ...row } = v
      return v.user === uid && v.state === 'accepted' && !a.cancelled ? { ...row, ticket } : row
    })
  return { ...a, registrations, filled: filled(a) }
}
function register(ctx) {
  const { c, u, p, now } = ctx
  requireMember(ctx)
  const a = find(c.activities, p.id)
  check(!a.cancelled && now < a.end, '活动已结束或已取消')
  const previous = a.registrations.find((v) => v.user === u.id)
  if (p.cancel === true) {
    check(
      previous && ['accepted', 'pending'].includes(previous.state) && !previous.checked,
      '无法取消报名',
      409,
    )
    previous.state = 'cancelled'
    previous.ticket = null
    return
  }
  check(now < a.deadline, '报名已截止')
  check(!previous || ['rejected', 'cancelled'].includes(previous.state), '请勿重复报名', 409)
  check(filled(a) < a.capacity, '活动名额已满', 409)
  const answers = p.answers ?? []
  let material
  if (a.material && a.material !== 'none') {
    material = str(p.material, 40)
    asset(ctx.db, material, u, a.material)
    const item = ctx.db.one('SELECT owner FROM artwork WHERE id=?', material)
    can(item.owner === u.id)
  }
  check(Array.isArray(answers) && answers.length === a.fields.length, '请完整填写报名表')
  const r = {
    id: id(),
    user: u.id,
    ...(material ? { material } : {}),
    answers: answers.map((v, i) => (a.options?.[i]?.length ? choose(str(v, 160), a.options[i]) : str(v, 160))),
    time: now,
    state: a.review ? 'pending' : 'accepted',
    ticket: id(),
    checked: null,
  }
  if (previous) a.registrations.splice(a.registrations.indexOf(previous), 1)
  a.registrations.push(r)
  ctx.db.emit('registration.created', c.id, u.id, now, { id: a.id, registration: r.id }, ['registration'])
  notify(c, u.id, a.name + (a.review ? ' 已提交报名' : ' 报名成功'), now)
  return { id: r.id, state: r.state }
}
function auditRegistration({ c, u, p, now }) {
  can(manager(c, u))
  const a = find(c.activities, p.id)
  check(!a.cancelled && now < a.end, '活动不可用')
  const r = find(a.registrations, p.registration)
  check(r.state === 'pending', '报名已处理', 409)
  const verdict = choose(p.verdict, ['accepted', 'rejected'])
  if (verdict === 'accepted') check(filled(a) < a.capacity, '名额已满', 409)
  r.state = verdict
  notify(c, r.user, a.name + (r.state === 'accepted' ? ' 报名已通过' : ' 报名未通过'), now)
}
function attendance({ c, u, p, now, db }) {
  can(manager(c, u))
  const a = find(c.activities, p.id)
  check(!a.cancelled && now >= a.start && now < a.end, '不在活动签到时间')
  const ticket = str(p.ticket, 40)
  const r = a.registrations.find((v) => v.ticket === ticket && v.state === 'accepted')
  check(r, '凭证无效', 404)
  check(!r.checked, '凭证已核销', 409)
  check(!r.expires || r.expires > now, '凭证已过期，请刷新', 410)
  r.checked = now
  score(c, r.user, now, 'event', 15, 'event:' + a.id)
  notify(c, r.user, a.name + ' 签到成功', now)
  db.enqueue(c.id, 'recognize', { user: r.user }, now)
  return { user: r.user }
}
function ticket(ctx) {
  requireMember(ctx)
  const { u, p, c, now } = ctx
  const a = find(c.activities, p.id)
  check(!a.cancelled && now < a.end, '活动已结束')
  const r = a.registrations.find((v) => v.user === u.id && v.state === 'accepted')
  can(r && !r.checked)
  r.ticket = id()
  r.expires = Math.min(now + 300000, a.end)
  return { ticket: r.ticket, expires: r.expires }
}
export const activities = { ticket, event, register, auditRegistration, attendance }
