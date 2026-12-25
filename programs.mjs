import {
  id,
  can,
  check,
  choose,
  str,
  strings,
  num,
  find,
  day,
  wallet,
  requireMember,
  staff,
  oneDay,
} from './core.mjs'
import { isPublished } from './community.mjs'
import { heat } from './engagement.mjs'

function range(p) {
  const start = num(p.start, 0, 8640000000000000)
  return { start, end: num(p.end, start + 1, 8640000000000000) }
}
export const active = (v, now) => !v.disabled && v.start <= now && now < v.end

function manage(ctx, key, fields) {
  const { c, p, u } = ctx
  can(staff(u))
  const list = (c[key] ??= [])
  const old = p.id ? find(list, p.id) : null
  if (old && p.disabled !== undefined) {
    old.disabled = choose(p.disabled, [true, false])
    return { id: old.id }
  }
  const v = { id: old?.id ?? id(), title: str(p.title, 80), ...range(p), ...fields() }
  if (old) Object.assign(old, v)
  else list.push(v)
  return { id: v.id }
}
function campaign(ctx) {
  const { c, p } = ctx
  return manage(ctx, 'campaigns', () => {
    const capacity = num(p.capacity, 1, 100000)
    const claimed = Object.values(c.wallets).filter((w) => w.claims.includes(p.id)).length
    check(!claimed, '已有领取记录，只能停用活动', 409)
    return {
      goal: choose(p.goal, ['sign', 'post', 'both', 'support', 'heat']),
      threshold: num(p.threshold ?? 1, 1),
      capacity,
      reward: num(p.reward, 1, 30),
    }
  })
}
function state(c, user, v, now) {
  const w = wallet(c, user),
    claimed = w.claims.includes(v.id)
  const signs = w.signs.filter(
    (date) => date >= day(v.start) && date < day(v.end - 1, 1) && date <= day(now),
  ).length
  const posts = c.entries.filter(
    (e) => e.user === user && !e.parent && isPublished(c, e) && e.published >= v.start && e.published < v.end,
  ).length
  const current = {
    sign: signs,
    post: posts,
    both: Math.min(signs, posts),
    support: +c.supporters.includes(user),
    heat: heat(c, day(v.start)),
  }[v.goal]
  const left = v.capacity - Object.values(c.wallets).filter((w) => w.claims.includes(v.id)).length
  return {
    ...v,
    current,
    claimed,
    signs,
    posts,
    left,
    claimable: !claimed && left > 0 && current >= v.threshold && active(v, now) && c.members.includes(user),
  }
}
function redeem(ctx) {
  requireMember(ctx)
  const { c, u, p, now, db } = ctx
  const v = state(c, u.id, find(c.campaigns ?? [], p.id), now)
  check(v.claimable, '未达成、已领取、名额已满或不在活动期间', 409)
  const w = wallet(c, u.id)
  w.claims.push(v.id)
  w.ledger.unshift({ id: id(), campaign: v.id, date: day(now), amount: v.reward, reason: v.title })
  db.emit('campaign.claimed', c.id, u.id, now, { campaign: v.id }, ['recognize'])
  return { reward: v.reward }
}
function placement(ctx) {
  const { p } = ctx
  return manage(ctx, 'placements', () => ({
    kind: choose(p.kind, ['live', 'banner', 'album', 'recommendation', 'highlight']),
    details: str(p.details ?? '', 240, 0),
    position: num(p.position ?? 0, 0, 100),
    audience: choose(p.audience ?? 'all', ['all', 'joined', 'supporters']),
  }))
}
function reserve(ctx) {
  requireMember(ctx)
  const { c, p, u, now, db } = ctx,
    slot = find(c.calendar, p.id)
  check(slot.when > now, '预约已截止', 409)
  slot.watchers = (slot.watchers ?? []).filter((x) => x !== u.id)
  if (choose(p.active, [true, false])) {
    slot.watchers.push(u.id)
    enqueueReminder(db, c, slot, now)
  }
  return { reserved: p.active }
}
export function enqueueReminder(db, c, slot, now) {
  if (!slot.watchers?.length || slot.when <= now) return
  db.enqueue(
    c.id,
    'appointment',
    { id: slot.id, when: slot.when },
    Math.max(now, slot.when - 600000),
    'slot-' + slot.id + '-' + slot.when,
  )
}
function curate({ c, u, p, now }) {
  can(staff(u))
  const refs = strings(p.items, 300, 40)
  for (const key of refs) check(isPublished(c, find(c.entries, key)), '只能选择已发布内容')
  const until = num(p.until, now + 1, now + 30 * oneDay)
  c.selection = { refs, until, version: (c.selection?.version ?? 0) + 1 }
  return c.selection
}
export function programme(c, u, now) {
  const editing = staff(u)
  const campaigns = (c.campaigns ?? [])
    .filter((x) => editing || active(x, now))
    .map((x) => state(c, u.id, x, now))
  const placements = (c.placements ?? []).filter(
    (v) =>
      editing ||
      (active(v, now) &&
        (v.audience === 'all' || (v.audience === 'joined' ? c.members : c.supporters).includes(u.id))),
  )
  return {
    campaigns,
    placements,
    rankVersion: c.rankVersion ?? 0,
    links: editing ? (c.links ?? []) : undefined,
    switches: c.switches ?? { posting: true, commenting: true },
    supported: c.supporters.includes(u.id),
  }
}
function switches({ c, u, p, now }) {
  can(c.owner === u.id || staff(u))
  const key = choose(p.key, ['posting', 'commenting'])
  c.switches ??= { posting: true, commenting: true }
  c.switches[key] = choose(p.enabled, [true, false])
  c.updated = now
  return c.switches
}
function link({ c, u, p, db, now }) {
  can(staff(u))
  const key = str(p.id, 64)
  check(db.one('SELECT id FROM catalog_items WHERE id=?', key), '目录项不存在', 404)
  c.links = (c.links ?? []).filter((v) => v !== key)
  if (choose(p.active, [true, false])) c.links.push(key)
  db.emit('entity.changed', c.id, u.id, now, { entity: key }, ['index'])
  return { links: c.links }
}
export const programs = { campaign, redeem, placement, reserve, curate, switches, link }
