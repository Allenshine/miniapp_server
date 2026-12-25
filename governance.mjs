import { controls, validateLinks } from './controls.mjs'
import {
  account,
  cleanContent,
  staff,
  lead,
  manager,
  can,
  check,
  id,
  str,
  strings,
  choose,
  num,
  asset,
  config,
  makeCircle,
  notify,
  band,
  undoAllowed,
  oneDay,
  find,
} from './core.mjs'

import { enqueueReminder } from './programs.mjs'
import { registry } from './registry.mjs'
function verify(rows) {
  for (const key of ['name', 'entity']) {
    const values = rows.map((row) => row[key].normalize('NFKC').toLowerCase())
    check(new Set(values).size === values.length, '圈名或关联实体重复', 409)
  }
}
function validateChanges(db, changes) {
  const rows = new Map(db.list('circles').map((row) => [row.id, row]))
  for (const change of changes) {
    const old = rows.get(change.circle)
    check((old?.version ?? 0) === change.version, '配置已更新，请重新提审', 409)
    validateLinks(db, change.settings, old)
    rows.set(change.circle, change.settings)
  }
  const seen = new Set()
  for (const c of rows.values())
    for (const v of c.programs ?? []) {
      check(!seen.has(v.key), '子社群编号已绑定其他圈子', 409)
      seen.add(v.key)
    }
  verify([...rows.values()])
}
function propose({ db, u, p, now }) {
  can(staff(u))
  check(
    Array.isArray(p.changes) && p.changes.length > 0 && p.changes.length <= 100,
    '一次可提交 1 至 100 项变更',
  )
  const changes = p.changes.map((row) => {
    check(row && typeof row === 'object', '变更格式错误')
    const old = row.circle ? db.get('circles', row.circle) : null
    if (old) check(row.version === old.version, '配置版本冲突', 409)
    const settings = config(row.data, old ?? {})
    if (old && row.data.policy)
      settings.policy = config({ policy: { ...old.policy, ...row.data.policy } }, old).policy
    if (settings.background) asset(db, settings.background, u, 'image')
    return {
      circle: old?.id ?? id(),
      version: old?.version ?? 0,
      settings,
      before: old ? config({}, old) : null,
    }
  })
  check(new Set(changes.map((v) => v.circle)).size === changes.length, '同一圈子只能出现一次')
  validateChanges(db, changes)
  if (p.preview === true) return { changes, preview: true }
  return db.put('reviews', {
    id: id(),
    author: u.id,
    instance: id(),
    task: id(),
    changes,
    state: 'pending',
    created: now,
    reason: str(p.reason ?? '', 180, 0),
  })
}
function decide({ db, u, p, now }) {
  can(staff(u))
  const r = db.get('reviews', p.id)
  check(r.state === 'pending', '这条申请已处理', 409)
  const verdict = choose(p.verdict, ['accepted', 'rejected', 'withdrawn'])
  if (verdict === 'withdrawn') can(u.id === r.author)
  else can(lead(u) && u.id !== r.author, '需要另一位主管审核')
  if (verdict === 'accepted') {
    validateChanges(db, r.changes)
    for (const change of r.changes) {
      const c = change.version
        ? db.get('circles', change.circle)
        : makeCircle(change.settings, now, change.circle)
      Object.assign(c, change.settings, { updated: now, version: change.version + 1 })
      c.admins = c.admins.filter((v) => v !== c.owner)
      if (!c.members.includes(c.owner)) c.members.push(c.owner)
      c.blocks = (c.blocks ?? []).filter((b) => b.user !== c.owner)
      c.bans = c.bans.filter((b) => b.user !== c.owner)
      db.put('circles', c)
      for (const uid of new Set([c.owner, ...c.admins])) notifyChange(db, c, uid, now, r.id)
      db.enqueue(c.id, 'announcement', { text: '圈子资料已更新' }, now)
      db.emit('catalog.changed', c.id, u.id, now, { version: c.version }, ['index'])
      db.log(now, u.id, 'apply', c.id, r.id)
    }
  }
  return db.put('reviews', {
    ...r,
    state: verdict,
    reviewer: u.id,
    decided: now,
    note: str(p.note ?? '', 180, verdict === 'rejected' ? 1 : 0),
  })
}
function notifyChange(db, c, uid, now, key) {
  db.enqueue(c.id, 'ownerNotice', { uid }, now, 'config-' + key + '-' + c.id + '-' + uid)
}
function members({ c, u, p, now }) {
  can(c.owner === u.id || staff(u))
  const target = account(p.user)
  check(
    c.members.includes(target.id) &&
      !c.blocks?.some((b) => b.user === target.id) &&
      !c.bans.some((b) => b.user === target.id && b.until > now) &&
      !staff(target) &&
      target.id !== c.owner,
    '请选择圈内非圈主成员',
  )
  const mode = choose(p.mode, ['grant', 'revoke', 'transfer'])
  c.admins = c.admins.filter((v) => v !== target.id)
  if (mode === 'grant') {
    check(c.admins.length < 10, '管理员人数已达上限')
    c.admins.push(target.id)
  }
  if (mode === 'transfer') {
    can(c.owner === u.id || lead(u))
    c.owner = target.id
    c.bans = c.bans.filter((v) => v.user !== target.id)
    c.version++
    c.updated = now
  }
  notify(c, target.id, '圈内管理身份已更新', now)
}
function punish({ c, u, p, now }) {
  can(manager(c, u))
  const target = account(p.user)
  can(c.members.includes(target.id) && !manager(c, target), '只能对普通成员操作')
  const old = c.bans.find((b) => b.user === target.id && b.until > now)
  if (old) undoAllowed(c, u, old)
  c.bans = c.bans.filter((b) => b.user !== target.id)
  const hours = num(p.hours, 0, 24 * 365)
  if (hours)
    c.bans.push({
      user: target.id,
      until: now + hours * 3600000,
      reason: str(p.reason, 120),
      side: band(c, u),
      actor: u.id,
    })
  else check(old, '暂无生效中的禁言')
  notify(c, target.id, hours ? '已禁言 ' + hours + ' 小时，原因是' + p.reason : '禁言已解除', now)
}
function membership({ c, u, p, now, db }) {
  can(!staff(u), '请切换至成员身份')
  const joined = c.members.includes(u.id)
  if (choose(p.mode, ['join', 'leave']) === 'join') {
    if (!joined) {
      c.members.push(u.id)
      notify(c, u.id, '欢迎加入' + c.name, now)
    }
    return { joined: true }
  }
  can(c.owner !== u.id, '请先移交圈主身份')
  c.members = c.members.filter((v) => v !== u.id)
  c.admins = c.admins.filter((v) => v !== u.id)
  for (const item of c.calendar) if (item.watchers) item.watchers = item.watchers.filter((v) => v !== u.id)
  for (const group of c.groups) {
    if (group.subscribers.includes(u.id)) {
      group.subscribers = group.subscribers.filter((v) => v !== u.id)
      db.enqueue(c.id, 'group', { id: group.id }, now)
    }
  }
  return { joined: false }
}
function directory({ c, u, p, now, db }) {
  can(staff(u))
  const list = choose(p.list, ['calendar', 'goods'])
  const arr = c[list]
  if (p.remove === true) {
    arr.splice(arr.indexOf(find(arr, p.id)), 1)
    return
  }
  const row = { id: p.id ?? id(), title: str(p.title, 70), details: str(p.details ?? '', 300, 0) }
  if (list === 'calendar') row.when = num(p.when, 0, 8640000000000000)
  else {
    row.price = num(p.price, 0, 100000000)
    row.available = p.available !== false
  }
  if (p.id) Object.assign(find(arr, p.id), row)
  else arr.push(row)
  if (list === 'calendar') enqueueReminder(db, c, find(arr, row.id), now)
  c.updated = now
  return row
}
export const globalCommands = {
  ...registry,
  ...controls,
  propose,
  decide,
  callback(ctx) {
    const { db, p, u } = ctx
    can(staff(u))
    const key = str(p.delivery, 96),
      body = JSON.stringify([u.id, p.id, p.instance, p.task, p.verdict, p.note ?? ''])
    const old = db.one('SELECT * FROM callbacks WHERE id=?', key)
    if (old) {
      check(old.body === body, '回调内容冲突', 409)
      return JSON.parse(old.result)
    }
    const review = db.get('reviews', p.id)
    check(review.instance && p.instance === review.instance && p.task === review.task, '审批任务不匹配', 409)
    const result = decide(ctx)
    db.run('INSERT INTO callbacks VALUES(?,?,?)', key, body, JSON.stringify(result))
    return result
  },
  retry({ db, u, p, now }) {
    can(lead(u))
    const job = db.get('jobs', p.id)
    check(job.status === 'failed', '只能重试已失败任务')
    db.put('jobs', { ...job, status: 'waiting', due: now, tries: 0 })
  },
}
export const governance = {
  members,
  punish,
  restrict({ c, u, p, now }) {
    can(manager(c, u))
    const target = account(p.user)
    can(c.members.includes(target.id) && !manager(c, target))
    const current = c.blocks?.find((v) => v.user === target.id)
    if (current) undoAllowed(c, u, current)
    const block = choose(p.active, [true, false])
    check(!!current !== block, '限制状态无变化', 409)
    c.blocks = (c.blocks ?? []).filter((v) => v.user !== target.id)
    if (block)
      c.blocks.push({ user: target.id, at: now, actor: u.id, side: band(c, u), reason: str(p.reason, 120) })
    return { blocked: block }
  },
  membership,
  directory,
  vocabulary({ c, u, p }) {
    can(manager(c, u))
    c.words[band(c, u)] = strings(p.words, 200, 40)
  },
  fanTitle({ c, u, p, now }) {
    can(manager(c, u))
    c.fanName = cleanContent(c, p.name, 16)
    c.version++
    c.updated = now
  },
  read({ c, u, p }) {
    for (const msg of c.inbox) if (msg.user === u.id && (!p.id || msg.id === p.id)) msg.read = true
  },
  announce({ db, c, u, p, now }) {
    can(manager(c, u))
    const due = num(p.when ?? now, now, now + 365 * oneDay)
    const text = str(p.text, 500)
    const row = { id: id(), text, due }
    c.announcements.push(row)
    db.enqueue(c.id, 'announcement', { text }, due, row.id)
    return row
  },
  supporter({ c, u, p }) {
    can(lead(u))
    const user = account(p.user)
    check(!staff(user), '请选择成员')
    c.supporters = c.supporters.filter((v) => v !== user.id)
    if (p.active === true) c.supporters.push(user.id)
  },
}
