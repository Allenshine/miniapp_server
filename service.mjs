import {
  check,
  can,
  day,
  month,
  num,
  staff,
  manager,
  accounts,
  visible,
  wallet,
  balance,
  config,
  choose,
  find,
  account,
} from './core.mjs'
import { globalCommands, governance } from './governance.mjs'
import { community, isPublished, rankEntries } from './community.mjs'
import { activities, registrationView } from './activities.mjs'
import { engagement, heat, leaderboard, claimInfo, streak, progress, total, unlock } from './engagement.mjs'

const commands = { ...governance, ...community, ...activities, ...engagement }
export const actions = [...Object.keys(globalCommands), ...Object.keys(commands)]
export function perform(db, u, op, p, nonce, now = Date.now()) {
  check(actions.includes(op), '操作不存在', 404)
  check(p && typeof p === 'object' && !Array.isArray(p), '请提供 JSON 对象')
  return db.perform(u.id, nonce, { op, p }, () => {
    const ctx = { u, p, now, db }
    const global = Object.hasOwn(globalCommands, op)
    if (!global) {
      ctx.c = db.get('circles', p.circle)
      can(visible(ctx.c, u))
    }
    const output = (global ? globalCommands : commands)[op](ctx)
    if (ctx.c) {
      if (['rule', 'supporter'].includes(op)) for (const uid of ctx.c.members) unlock(ctx.c, uid, now)
      if (['moderate', 'batchModerate', 'submit', 'react'].includes(op)) ctx.c.ranks = []
      ctx.c.seq++
      db.put('circles', ctx.c)
    }
    db.log(now, u.id, op, ctx.c?.id ?? '', typeof p.id === 'string' ? p.id : (output?.id ?? ''))
    return output
  })
}
function badgeProfile(c, uid) {
  const w = wallet(c, uid)
  return {
    user: uid,
    days: w.signs.length,
    points: total(w),
    worn: c.badges.find((b) => b.id === w.worn)?.name ?? null,
    role: uid === c.owner ? '圈主' : c.admins.includes(uid) ? '管理员' : '成员',
  }
}
function summary(c, u, now) {
  return {
    id: c.id,
    name: c.name,
    bio: c.bio,
    color: c.color,
    type: c.type,
    fanName: c.fanName,
    version: c.version,
    updated: c.updated,
    background: c.background,
    tabs: c.tabs,
    status: c.status,
    memberCount: c.members.length,
    joined: c.members.includes(u.id),
    owner: c.owner,
    heat: heat(c),
    signed: c.wallets[u.id]?.signs.includes(day(now)) ?? false,
    managing: manager(c, u),
    posts: c.entries.filter((e) => !e.parent && isPublished(c, e)).length,
    unread: c.inbox.filter((v) => v.user === u.id && !v.read).length,
    today: Object.values(c.wallets).filter((w) => w.signs.includes(day(now))).length,
    ...(manager(c, u)
      ? { entity: c.entity, pending: c.entries.filter((e) => e.state === 'pending').length }
      : {}),
  }
}
export function dashboard(db, u, now = Date.now()) {
  const circles = db
    .list('circles')
    .filter((c) => visible(c, u))
    .map((c) => summary(c, u, now))
    .sort((a, b) => b.heat - a.heat || b.updated - a.updated)
  const data = {
    viewer: u,
    circles,
    day: day(now),
    now,
    accounts,
    types: [...new Set(circles.map((c) => c.type))],
  }
  if (staff(u)) {
    data.reviews = db.list('reviews')
    data.jobs = db
      .list('jobs')
      .slice(0, 500)
      .map(({ input, ...job }) => job)
    data.audit = db.query('SELECT * FROM audit ORDER BY id DESC LIMIT 500')
  }
  return data
}
function entryView(c, u, entry) {
  const { likes, pin, hidden, reason, ...row } = entry
  const admin = manager(c, u)
  return {
    ...row,
    liked: likes.includes(u.id),
    likes: likes.length,
    pinned: Boolean(pin),
    hidden: Boolean(hidden),
    ...(admin ? { pinSide: pin?.side, hideSide: hidden?.side } : {}),
    ...(admin || entry.user === u.id ? { reason } : {}),
    profile: badgeProfile(c, entry.user),
  }
}
function allowed(c, u, e) {
  return (
    manager(c, u) ||
    isPublished(c, e) ||
    (e.user === u.id && e.state !== 'removed' && !e.hidden && (!e.parent || isPublished(c, e)))
  )
}
export function circleData(db, u, key, now = Date.now(), period = 'week') {
  const c = db.get('circles', key)
  can(visible(c, u))
  const admin = manager(c, u),
    w = wallet(c, u.id)
  const ranks = c.ranks.length ? c.ranks : rankEntries(c, now)
  const order = new Map(ranks.map((key, i) => [key, i]))
  const entries = c.entries
    .filter((e) => allowed(c, u, e) && e.state !== 'removed')
    .map((e) => entryView(c, u, e))
    .sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9) || b.created - a.created)
  const data = {
    ...summary(c, u, now),
    window: c.window,
    reviewPosts: c.reviewPosts,
    members: c.members.map((uid) => badgeProfile(c, uid)),
    admins: c.admins,
    entries,
    period,
    stats: {
      videos: entries.filter((e) => e.kind === 'video' && e.state === 'published' && !e.hidden).length,
      comments: entries.filter((e) => e.parent && e.state === 'published' && !e.hidden).length,
      submissions: entries.filter((e) => e.user === u.id && !e.parent).length,
    },
    calendar: c.calendar.slice().sort((a, b) => a.when - b.when),
    goods: c.goods.filter((v) => v.available || admin),
    activities: c.activities.map((a) => registrationView(a, u.id, admin)),
    groups: c.groups
      .filter((g) => admin || g.status === 'live')
      .map(({ ref, subscribers, ...g }) => ({
        ...g,
        ...(admin || subscribers.includes(u.id) ? { ref } : {}),
        followers: subscribers.length,
        following: subscribers.includes(u.id),
      })),
    badges: c.badges.map((b) => ({
      ...b,
      progress: progress(c, u.id, b.rule, now),
      owned: w.medals.includes(b.id),
    })),
    tasks: c.tasks.map((t) => ({ ...t, ...claimInfo(c, u.id, t, now) })),
    benefits: c.benefits.map((b) => ({ ...b, claimable: heat(c) >= b.threshold && !w.claims.includes(b.id) })),
    board: leaderboard(c, now, period),
    wallet: {
      ...w,
      balance: balance(w),
      streak: streak(w, day(now)),
      monthDays: w.signs.filter((v) => v.startsWith(month(now))).length,
    },
    inbox: c.inbox.filter((v) => v.user === u.id),
    announcements: c.announcements.filter((v) => admin || v.due <= now),
    bans: c.bans.filter((b) => b.until > now && (admin || b.user === u.id)),
  }
  if (admin) {
    data.words = c.words
    if (staff(u)) {
      data.config = config({}, c)
      data.supporters = c.supporters
    }
  }
  return data
}
export function resources(db, u, key, section, params, now = Date.now()) {
  const d = circleData(db, u, key, now, params.get('period') ?? 'week')
  if (!section) return d
  const views = {
    posts: d.entries.filter((v) => !v.parent),
    discussion: d.entries.filter((v) => v.parent),
    news: d.entries.filter((v) => ['news', 'appearance'].includes(v.kind)),
    personal: d.entries.filter((v) => v.user === (params.get('user') || u.id)),
    profile: d.members,
    activities: d.activities,
    groups: d.groups,
    subscriptions: d.groups.filter((g) => g.following),
    inbox: d.inbox,
    rank: d.board,
    calendar: d.calendar,
    ledger: d.wallet.ledger,
    badges: d.badges,
    tasks: d.tasks,
    benefits: d.benefits,
    goods: d.goods,
    admins: d.members.filter((m) => m.role !== '成员'),
    bans: d.bans,
    announcements: d.announcements,
    ...(d.managing ? { moderation: d.entries, keywords: d.words } : {}),
  }
  if (section === 'settings')
    return { tabs: d.tabs, fanName: d.fanName, theme: d.color, background: d.background, window: d.window }
  if (section === 'myGroups') return d.groups.filter((g) => g.following)
  if (section === 'daily') {
    const dates = new Map()
    for (const date of d.wallet.signs) dates.set(date, { date, signed: true, events: [] })
    for (const event of d.calendar) {
      const date = day(event.when)
      const cell = dates.get(date) ?? { date, signed: false, events: [] }
      cell.events.push(event)
      dates.set(date, cell)
    }
    return [...dates.values()].sort((a, b) => a.date.localeCompare(b.date))
  }
  if (section === 'roster' || section === 'registration' || section === 'questions') {
    const activity = find(d.activities, params.get('id'))
    if (section === 'questions') return activity.fields
    if (section === 'roster') {
      can(d.managing)
      return activity.registrations
    }
    return activity.registrations.find((r) => r.user === u.id) ?? null
  }
  if (section === 'calendarStatus')
    return { signs: d.wallet.signs, monthDays: d.wallet.monthDays, streak: d.wallet.streak }
  if (section === 'stats') return d.stats
  if (section === 'profile' && params.has('user'))
    return find(
      d.members.map((m) => ({ ...m, id: m.user })),
      params.get('user'),
    )
  if (section === 'periods') return ['day', 'week', 'month', 'all']
  check(Object.hasOwn(views, section), '资源不存在', 404)
  let rows = views[section]
  if (!Array.isArray(rows)) return rows
  if (params.has('id')) return find(rows, params.get('id'))
  if (params.has('q'))
    rows = rows.filter((r) =>
      [r.name, r.body, r.title, r.user && account(r.user).name].some((t) =>
        t?.toLowerCase().includes(params.get('q').toLowerCase()),
      ),
    )
  const start = num(Number(params.get('offset') ?? 0)),
    limit = num(Number(params.get('limit') ?? 30), 1, 100)
  return {
    total: rows.length,
    items: rows.slice(start, start + limit),
    next: start + limit < rows.length ? start + limit : null,
  }
}
