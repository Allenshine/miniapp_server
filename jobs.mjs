import { account, notify, day, find } from './core.mjs'
import { processImport, rankEntries, isPublished } from './community.mjs'
import { unlock, heat } from './engagement.mjs'

function scheduled(db, now) {
  db.run('DELETE FROM accounts WHERE expiry<=?', now)
  const hour = Math.floor(now / 3600000)
  for (const c of db.list('circles')) {
    db.enqueue(c.id, 'rank', {}, now, c.id + '-rank-' + hour)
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
    case 'rank':
      c.ranks = rankEntries(c, now)
      break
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
export function drain(db, now = Date.now(), schedule = false) {
  if (schedule) db.tx(() => scheduled(db, now))
  let count = 0,
    errors = 0
  for (let pass = 0; pass < 4; pass++) {
    const due = db.query(
      `SELECT id FROM jobs WHERE json_extract(data,'$.status')='waiting'
      AND json_extract(data,'$.due')<=? ORDER BY rowid LIMIT 100`,
      now,
    )
    if (!due.length) break
    for (const row of due) {
      db.tx(() => {
        const job = db.get('jobs', row.id)
        if (job.status !== 'waiting' || job.due > now) return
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
        }
        db.put('jobs', job)
      })
    }
  }
  return { count, errors }
}
