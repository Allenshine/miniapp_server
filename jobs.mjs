import { account, notify, day, find, id } from './core.mjs'
import { processImport, rankEntries, isPublished } from './community.mjs'
import { enqueueEvent } from './activities.mjs'
import { unlock, heat } from './engagement.mjs'

const assignments = {
  sorter: ['rank'],
  delivery: ['ownerNotice', 'announcement', 'reply', 'appointment', 'opening', 'registration'],
  bridge: ['group', 'ingest'],
  rewards: ['daily', 'weekly', 'reminder', 'recognize'],
  indexer: ['index'],
}
export const workerRoles = ['scheduler', ...Object.keys(assignments)]
export function tick(db, role, now) {
  let result = { count: 0, errors: 0 }
  if (role === 'scheduler') db.tx(() => scheduled(db, now))
  else result = drain(db, now, false, role)
  db.run('INSERT OR REPLACE INTO ticks VALUES(?,?)', role, now)
  return result
}
function scheduled(db, now) {
  db.run('DELETE FROM snapshots WHERE expires<=?', now)
  db.run('DELETE FROM certificates WHERE expires<=?', now)
  db.run('DELETE FROM spans WHERE seq<(SELECT MAX(seq)-10000 FROM spans)')
  db.run('DELETE FROM ranking WHERE created<?', now - 7 * 86400000)
  db.run('DELETE FROM accounts WHERE expiry<=?', now)
  const hour = Math.floor(now / 3600000)
  const last = db.one("SELECT stamp FROM checkpoints WHERE role='schedule'")?.stamp ?? now
  db.run("INSERT OR REPLACE INTO checkpoints VALUES('schedule',?)", Math.max(last, now))
  for (const c of db.list('circles')) {
    db.enqueue(c.id, 'rank', {}, now, c.id + '-rank-' + hour)
    // Coalesce missed maintenance; never send stale reminders.
    const gap = Math.min(7, Math.max(0, Math.round((Date.parse(day(now)) - Date.parse(day(last))) / 86400000)))
    if (gap) {
      db.enqueue(c.id, 'index', {}, now, c.id + '-repair-' + day(now))
      for (let n = 1; n <= gap; n++)
        if (new Date(day(now, -n)).getUTCDay() === 0) {
          db.enqueue(c.id, 'weekly', {}, now, c.id + '-weekly-' + day(now, -n))
          break
        }
    }
    for (const a of c.activities) enqueueEvent(db, c, a, now)
    db.enqueue(c.id, 'daily', {}, now, c.id + '-daily-' + day(now))
    if (new Date(now + 28800000).getUTCDay() === 0)
      db.enqueue(c.id, 'weekly', {}, now, c.id + '-weekly-' + day(now))
    if (new Date(now + 28800000).getUTCHours() >= 18)
      db.enqueue(c.id, 'reminder', {}, now, c.id + '-reminder-' + day(now))
  }
}
function consume(db, job, now) {
  const c = db.get('circles', job.circle),
    p = job.input
  switch (job.type) {
    case 'ownerNotice':
      if (c.owner === p.uid || c.admins.includes(p.uid)) notify(c, p.uid, '运营配置已审核生效', now, job.id)
      break
    case 'daily':
      c.bans = c.bans.filter((v) => v.until > now)
      for (const user of c.members) unlock(c, user, now)
      break
    case 'weekly':
      if (c.status === 'live')
        for (const uid of c.members) {
          const earned = c.benefits.filter(
            (b) => heat(c) >= b.threshold && !c.wallets[uid]?.claims.includes(b.id),
          )
          if (earned.length) notify(c, uid, '有 ' + earned.length + ' 项热度权益待领取', now, job.id)
        }
      break
    case 'reminder':
      if (c.status === 'live')
        for (const uid of c.members)
          if (!c.wallets[uid]?.signs.includes(day(now)))
            notify(c, uid, '今天还没有签到，记得来' + c.name + '打卡', now, job.id)
      break
    case 'index': {
      db.index(c)
      return
    }
    case 'registration': {
      const a = c.activities.find((v) => v.id === p.id)
      if (!a || a.cancelled || !a.registrations.some((v) => v.id === p.registration && v.state === 'pending'))
        return
      for (const uid of new Set([c.owner, ...c.admins])) notify(c, uid, '待审核的报名 · ' + a.name, now, job.id)
      break
    }
    case 'opening': {
      const a = c.activities.find((v) => v.id === p.event)
      if (!a || a.cancelled || a.start !== p.start || a.end <= now) return
      for (const r of a.registrations)
        if (r.state === 'accepted' && !r.checked) notify(c, r.user, '活动提醒 · ' + a.name, now, job.id)
      break
    }
    case 'appointment': {
      const slot = c.calendar.find((v) => v.id === p.id)
      if (!slot || slot.when !== p.when || slot.when <= now || c.status !== 'live') return
      for (const uid of slot.watchers ?? [])
        if (c.members.includes(uid)) notify(c, uid, '即将开始 · ' + slot.title, now, job.id)
      break
    }
    case 'rank': {
      c.ranks = rankEntries(c, now)
      const version = Math.max(
        (c.rankVersion ?? 0) + 1,
        db.one('SELECT COALESCE(MAX(version),0)+1 AS n FROM ranking WHERE circle=?', c.id).n,
      )
      db.run('INSERT INTO ranking VALUES(?,?,?,?)', c.id, version, now, JSON.stringify(c.ranks))
      c.rankVersion = version
      break
    }
    case 'group': {
      const g = c.groups.find((v) => v.id === p.id)
      if (g) {
        g.synced = now
        g.syncedCount = g.subscribers.length
      }
      break
    }
    case 'recognize':
      unlock(c, p.user, now)
      break
    case 'announcement':
      for (const uid of c.members) notify(c, uid, p.text, now, job.id)
      break
    case 'reply': {
      const entry = find(c.entries, p.entry)
      const parent = find(c.entries, entry.parent)
      if (isPublished(c, entry) && entry.user !== parent.user)
        notify(c, parent.user, account(entry.user).name + ' 回复了你，' + entry.body.slice(0, 50), now, job.id)
      break
    }
    case 'ingest':
      processImport({ c, now, db }, p)
      c.ranks = []
      break
    default:
      throw new Error('未知任务类型')
  }
  db.put('circles', c)
}
export function drain(db, now = Date.now(), schedule = false, role = null) {
  if (schedule) db.tx(() => scheduled(db, now))
  let count = 0,
    errors = 0
  for (let pass = 0; pass < 4; pass++) {
    const types = assignments[role] ?? []
    const filter = role ? "AND json_extract(data,'$.type') IN (" + types.map(() => '?').join(',') + ')' : ''
    const due = db.query(
      `SELECT id FROM jobs WHERE json_extract(data,'$.status')='waiting'
      AND json_extract(data,'$.due')<=? ${filter} ORDER BY rowid LIMIT 100`,
      now,
      ...types,
    )
    if (!due.length) break
    for (const row of due) {
      db.tx(() => {
        const job = db.get('jobs', row.id)
        if (job.status !== 'waiting' || job.due > now) return
        const before = db.trace,
          started = Date.now()
        db.trace = job.trace ?? before ?? id()
        job.trace = db.trace
        job.tries++
        db.db.exec('SAVEPOINT delivery')
        try {
          consume(db, job, now)
          job.status = 'done'
          job.finished = now
          delete job.error
          count++
        } catch (err) {
          db.db.exec('ROLLBACK TO delivery')
          job.error = err.status ? err.message : '任务处理失败'
          job.due = now + 1000 * 2 ** job.tries
          if (job.tries >= 3) job.status = 'failed'
          errors++
        } finally {
          db.db.exec('RELEASE delivery')
          const trace = db.trace
          db.trace = before
          db.span(
            trace,
            'system',
            'queue',
            role ?? 'local',
            job.type,
            process.pid,
            started,
            Date.now() - started,
            job.error ? 500 : 200,
          )
        }
        db.put('jobs', job)
      })
    }
  }
  return { count, errors }
}
