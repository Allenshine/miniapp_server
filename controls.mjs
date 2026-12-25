import {
  account,
  accounts,
  can,
  check,
  choose,
  day,
  dateText,
  id,
  lead,
  num,
  str,
  strings,
  wallet,
} from './core.mjs'

export function validateLinks(db, settings, c) {
  for (const item of settings.programs ?? []) {
    check(
      item.entities.every(
        (key) => key === settings.entity || db.one('SELECT 1 FROM catalog_items WHERE id=?', key),
      ),
      '未登记的关联实体',
      409,
    )
    check(
      item.tasks.every((key) => c?.tasks.some((t) => t.id === key)),
      '任务不存在',
      409,
    )
  }
}
export function rotate({ db, u, p, now }) {
  const names = lead(u) && p.users !== undefined ? strings(p.users, accounts.length, 40) : [u.id]
  if (!lead(u)) can(p.users === undefined)
  check(names.length, '请指定用户')
  return names.map((uid) => {
    account(uid)
    const key = id()
    db.run(
      'INSERT INTO identities VALUES(?,?,?,1) ON CONFLICT(uid) DO UPDATE SET alias=excluded.alias,changed=excluded.changed,version=version+1',
      uid,
      key,
      now,
    )
    return db.one('SELECT * FROM identities WHERE uid=?', uid)
  })
}

export function migrateCredits({ db, u, p, now }) {
  can(lead(u))
  const apply = choose(p.apply ?? false, [true, false])
  check(Array.isArray(p.rows) && p.rows.length && p.rows.length <= 300, '请传入 1 至 300 笔历史流水')
  const changes = [],
    seen = new Set()
  for (const row of p.rows) {
    check(row && typeof row === 'object', '流水格式错误')
    const c = db.get('circles', row.circle)
    const user = account(row.user)
    check(c.members.includes(user.id), '成员不存在')
    const w = wallet(c, user.id),
      ref = str(row.reference, 80),
      amount = num(row.amount, 1, 100)
    const date = dateText(row.date)
    check(date <= day(now), '流水日期无效')
    const k = JSON.stringify([c.id, user.id, ref])
    check(!seen.has(k), '批内重复流水', 409)
    seen.add(k)
    const hit = w.ledger.find((v) => v.reference === ref)
    check(!hit || (hit.amount === amount && hit.date === date), '已存在不同流水', 409)
    if (hit) continue
    changes.push({ circle: c.id, user: user.id, reference: ref, date, amount })
    if (apply) {
      w.ledger.unshift({ id: id(), date, reference: ref, amount, reason: '历史补录' })
      db.put('circles', c)
      db.log(now, u.id, 'creditImported', c.id, ref)
    }
  }
  return { applied: apply, changes }
}

export function cleanup({ db, u, p, now }) {
  can(lead(u))
  const keys = strings(p.ids, 100, 40)
  check(keys.length, '请选择圈子')
  const apply = choose(p.apply ?? false, [true, false])
  return keys.map((key) => {
    const c = db.get('circles', key)
    const obsolete = c.bans.filter((b) => b.until <= now)
    const invalid = (c.programs ?? []).flatMap((v) => v.tasks.filter((k) => !c.tasks.some((t) => t.id === k)))
    if (apply && (obsolete.length || invalid.length)) {
      c.bans = c.bans.filter((v) => v.until > now)
      for (const v of c.programs ?? []) v.tasks = v.tasks.filter((k) => !invalid.includes(k))
      if (invalid.length) c.version++
      db.put('circles', c)
      db.log(now, u.id, 'cleanup', key)
    }
    return { circle: key, expired: obsolete.length, invalid }
  })
}
export const controls = { rotate, migrateCredits, cleanup }
