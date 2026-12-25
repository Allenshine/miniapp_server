import {
  check,
  can,
  choose,
  str,
  strings,
  account,
  staff,
  lead,
  types,
  dateText,
  day,
  wallet,
  score,
} from './core.mjs'
import { community } from './community.mjs'
import { unlock } from './engagement.mjs'

function entity({ db, u, p }) {
  can(staff(u))
  const row = { id: str(p.id, 64), name: str(p.name, 80), type: choose(p.type, types) }
  db.run('INSERT OR REPLACE INTO catalog_items VALUES(?,?)', row.id, JSON.stringify(row))
  return row
}
export function catalog(db, u, q) {
  can(staff(u))
  const query = (q.get('q') ?? '').trim().toLowerCase()
  const circles = db.list('circles')
  const entries = new Map(circles.map((c) => [c.entity, { id: c.entity, name: c.name, type: c.type }]))
  for (const row of db.query('SELECT * FROM catalog_items')) entries.set(row.id, JSON.parse(row.data))
  return [...entries.values()]
    .filter((v) => [v.id, v.name, v.type].some((x) => x.toLowerCase().includes(query)))
    .map((v) => ({
      ...v,
      circles: circles.filter((c) => c.entity === v.id || c.links?.includes(v.id)).map((c) => c.id),
    }))
}
// Validate the full batch before committing its jobs. A retry returns the original receipt.
function receive({ db, u, p, now }) {
  can(staff(u))
  const key = str(p.sourceId, 64),
    entity = str(p.entity, 64),
    body = JSON.stringify(p)
  const previous = db.one('SELECT * FROM event_sources WHERE source=?', key)
  if (previous) {
    check(previous.payload === body, '事件编号重复且数据不一致', 409)
    return JSON.parse(previous.result)
  }
  const targets = db
    .list('circles')
    .filter(
      (c) =>
        c.entity === entity ||
        c.links?.includes(entity) ||
        c.programs?.some((v) => v.status === 'live' && v.entities.includes(entity)),
    )
  check(targets.length, '没有匹配的圈子', 404)
  const jobs = targets.map((c) => {
    const parent = p.parents?.[c.id] ?? p.parent
    const result = community.ingest({ c, u, p: { ...p, parent }, db, now })
    db.put('circles', c)
    return { id: result.id, circle: c.id }
  })
  const result = { jobs }
  db.run('INSERT INTO event_sources VALUES(?,?,?)', key, body, JSON.stringify(result))
  return result
}
function rebuild({ db, u, p, now }) {
  can(lead(u))
  const keys = strings(p.ids, 100, 40)
  check(keys.length, '请指定重建范围')
  for (const key of keys) {
    const c = db.get('circles', key)
    db.emit('rebuild', c.id, u.id, now, {}, ['rank', 'daily', 'index'])
  }
  return { scheduled: keys.length }
}
function reconcile({ db, u, p, now }) {
  can(lead(u))
  check(Array.isArray(p.rows) && p.rows.length > 0 && p.rows.length <= 100, '需要 1 到 100 条校验记录')
  const apply = choose(p.apply ?? false, [false, true])
  const result = []
  for (const row of p.rows) {
    check(row && typeof row === 'object', '记录无效')
    const c = db.get('circles', row.circle),
      person = account(row.user)
    check(!staff(person), '仅支持成员')
    const dates = strings(row.signs ?? [], 366, 10).map(dateText)
    check(
      dates.every((d) => d <= day(now)),
      '不接受未来日期',
    )
    const w = wallet(c, person.id)
    const missing = dates.filter((date) => !w.signs.includes(date))
    const join = !c.members.includes(person.id)
    result.push({ circle: c.id, user: person.id, join, missing })
    if (!apply || (!join && !missing.length)) continue
    if (join) c.members.push(person.id)
    for (const date of missing) {
      w.signs.push(date)
      score(c, person.id, Date.parse(date + 'T00:00:00+08:00'), 'sign', 5, 'sign:' + date)
    }
    w.signs.sort()
    unlock(c, person.id, now)
    db.put('circles', c)
    db.emit('history.restored', c.id, u.id, now, { user: person.id }, ['rank'])
  }
  return { applied: apply, rows: result }
}
export const registry = { entity, receive, rebuild, reconcile }
