import {
  id,
  can,
  staff,
  check,
  num,
  str,
  choose,
  find,
  dateText,
  dayNumber,
  day,
  month,
  requireMember,
  score,
  wallet,
  balance,
  notify,
  account,
} from './core.mjs'

export function streak(w, until) {
  const days = new Set(w.signs)
  let n = 0,
    first = dayNumber(until)
  if (!days.has(until)) first--
  const numbers = new Set([...days].map(dayNumber))
  while (numbers.has(first - n)) n++
  return n
}
export function total(w, start = '') {
  return w.points.filter((v) => v.date >= start).reduce((n, v) => n + v.amount, 0)
}
export function heat(c, start = '') {
  return Object.values(c.wallets).reduce((n, w) => n + total(w, start), 0)
}
export function progress(c, user, rule, now, start = '') {
  const w = wallet(c, user)
  switch (rule) {
    case 'sign':
      return w.signs.filter((date) => date >= start).length
    case 'streak':
      return streak(w, day(now))
    case 'heat':
      return heat(c, start)
    case 'points':
      return total(w, start)
    case 'support':
      return +c.supporters.includes(user)
    case 'event':
      return c.activities.filter((a) =>
        a.registrations.some((r) => r.user === user && r.checked && day(r.checked) >= start),
      ).length
    default:
      return c.entries.filter(
        (e) =>
          e.user === user &&
          e.state === 'published' &&
          !e.hidden &&
          day(e.created) >= start &&
          (rule === 'comment' ? e.kind === 'comment' : !e.parent && (rule === 'post' || rule === e.kind)),
      ).length
  }
}
export function unlock(c, user, now) {
  const w = wallet(c, user)
  for (const b of c.badges) {
    if (w.medals.includes(b.id) || progress(c, user, b.rule, now) < b.threshold) continue
    w.medals.push(b.id)
    if (b.auto && !w.worn && user !== c.owner) w.worn = b.id
    notify(c, user, '获得勋章「' + b.name + '」', now)
  }
}
export function claimInfo(c, user, task, now) {
  const w = wallet(c, user)
  const period = month(now)
  const received = w.ledger.filter((v) => v.task === task.id && v.date.startsWith(period))
  const used = received.reduce((n, v) => n + v.amount, 0)
  const current =
    task.minLikes && ['post', 'video'].includes(task.rule)
      ? c.entries.filter(
          (e) =>
            e.user === user &&
            !e.parent &&
            !e.hidden &&
            e.state === 'published' &&
            day(e.created).startsWith(period) &&
            e.likes.length >= task.minLikes &&
            (task.rule === 'post' || e.kind === 'video'),
        ).length
      : progress(c, user, task.rule, now, period + '-01')
  const eligible = task.repeat ? Math.floor(current / task.threshold) : +(current >= task.threshold)
  const cap = c.policy?.monthlyCap
  const paid = w.ledger
    .filter((v) => v.task && v.date.startsWith(period) && v.amount > 0 && v.category !== 'benefits')
    .reduce((n, v) => n + v.amount, 0)
  const reward = Math.max(0, Math.min(task.reward, task.limit - used, cap ? cap - paid : Infinity))
  return { current, used, claimable: reward > 0 && received.length < eligible, reward }
}
export function leaderboard(c, now, period) {
  const today = day(now)
  const weekday = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7
  const start = { day: today, week: day(now, -weekday), month: month(now) + '-01', all: '' }[
    choose(period, ['day', 'week', 'month', 'all'])
  ]
  return c.members
    .map((user) => ({ user, points: total(wallet(c, user), start) }))
    .sort((a, b) => b.points - a.points || a.user.localeCompare(b.user))
    .map((r, i) => ({ ...r, rank: i + 1 }))
}
function sign(ctx) {
  const { c, u, p, now } = ctx
  requireMember(ctx)
  const date = dateText(p.date ?? day(now))
  const delta = dayNumber(day(now)) - dayNumber(date)
  check(delta >= 0 && delta <= c.window, '超出允许的签到日期')
  const w = wallet(c, u.id)
  check(!w.signs.includes(date), '当天已经签到', 409)
  if (delta) {
    check(balance(w) > 0, '补签卡不足', 409)
    w.ledger.unshift({ id: id(), date: day(now), target: date, amount: -1, reason: '补签' })
  }
  w.signs.push(date)
  w.signs.sort()
  score(c, u.id, now, 'sign', 5, 'sign:' + date)
  unlock(c, u.id, now)
  return { date, balance: balance(w), streak: streak(w, day(now)), days: w.signs.length }
}
function rule({ c, u, p }) {
  can(staff(u))
  const key = choose(p.list, ['badges', 'tasks', 'benefits'])
  const list = c[key]
  const existing = p.id ? find(list, p.id) : null
  if (p.remove === true) {
    check(existing, '需要指定规则')
    if (key === 'tasks')
      check(!c.programs?.some((v) => v.tasks.includes(existing.id)), '请先解除子社群中的任务关联', 409)
    list.splice(list.indexOf(existing), 1)
    if (key === 'badges')
      for (const w of Object.values(c.wallets)) {
        w.medals = w.medals.filter((v) => v !== existing.id)
        if (w.worn === existing.id) w.worn = null
      }
    return
  }
  const row = { id: existing?.id ?? id(), name: str(p.name, 40), threshold: num(p.threshold, 1) }
  check(!list.some((item) => item.name === row.name && item.id !== row.id), '规则名称重复', 409)
  row.rule =
    key === 'benefits'
      ? 'heat'
      : choose(p.rule, ['sign', 'post', 'video', 'comment', 'event', 'support', 'points', 'streak'])
  if (key === 'badges') row.auto = p.auto === true
  else {
    row.reward = num(p.reward, 1, 100)
    row.limit = key === 'tasks' ? num(p.limit ?? p.reward, 1, 1000) : row.reward
    row.repeat = key === 'tasks' && p.repeat === true
    if (key === 'tasks') row.minLikes = num(p.minLikes ?? existing?.minLikes ?? 0, 0, 1000000)
  }
  if (existing) Object.assign(existing, row)
  else list.push(row)
  return row
}
function claim(ctx) {
  const { c, u, p, now } = ctx
  requireMember(ctx)
  const w = wallet(c, u.id),
    date = day(now)
  const type = choose(p.list, ['tasks', 'benefits'])
  const t = find(c[type], p.id)
  let amount = t.reward
  if (type === 'tasks') {
    const info = claimInfo(c, u.id, t, now)
    check(info.claimable, '条件未达成或本期奖励已领完', 409)
    amount = info.reward
  } else {
    check(!w.claims.includes(t.id) && heat(c) >= t.threshold, '热度不足或权益已领取', 409)
    w.claims.push(t.id)
  }
  w.ledger.unshift({ id: id(), date, category: type, task: t.id, amount, reason: t.name })
  return { amount, balance: balance(w) }
}
export const engagement = {
  sign,
  rule,
  claim,
  wear(ctx) {
    requireMember(ctx)
    const { c, u, p } = ctx,
      w = wallet(c, u.id)
    if (p.id !== null) can(w.medals.includes(p.id), '尚未获得此勋章')
    w.worn = p.id
  },
  award({ c, u, p, now }) {
    can(staff(u))
    const user = account(p.user)
    check(c.members.includes(user.id), '用户尚未加入')
    const w = wallet(c, user.id)
    const ref = str(p.reference, 80)
    check(!w.ledger.some((v) => v.reference === ref), '奖励流水已存在', 409)
    w.ledger.unshift({
      id: id(),
      date: day(now),
      reference: ref,
      amount: num(p.amount, 1, 100),
      reason: str(p.reason, 60),
    })
    return { balance: balance(w) }
  },
}
