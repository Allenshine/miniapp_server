import { account, can, check, staff, lead, manager, Problem } from './core.mjs'
import { dashboard, perform, partitions, readPart, selectView } from './service.mjs'
import { boards, highlights } from './discovery.mjs'
import { workerRoles, tick } from './jobs.mjs'

import { catalog as listCatalog } from './registry.mjs'
import { snapshot, packPage, metrics, overview } from './feed.mjs'
export const roles = ['operations', 'gateway', 'conversation', 'approval', ...partitions, ...workerRoles]
const discussion = ['submit', 'react', 'moderate', 'batchModerate', 'vocabulary', 'candidates', 'receive']
const approvals = ['propose', 'decide', 'callback']
const events = ['register', 'auditRegistration', 'event', 'attendance', 'ticket']
const catalog = [
  'rule',
  'supporter',
  'directory',
  'entity',
  'campaign',
  'placement',
  'curate',
  'link',
  'rebuild',
  'reconcile',
  'migrateCredits',
  'cleanup',
]
export function entrypoint(u, request) {
  if (staff(u)) return 'operations'
  if (
    (request.kind === 'detail' && ['discussion', 'personal'].includes(request.section)) ||
    (request.kind === 'write' && discussion.includes(request.op))
  )
    return 'conversation'
  return 'gateway'
}
function writer(op) {
  if (approvals.includes(op)) return 'approval'
  if (discussion.includes(op)) return 'discussion'
  if (events.includes(op)) return 'activities'
  if (catalog.includes(op)) return 'catalog'
  if (op === 'group') return 'groups'
  return 'club'
}

// Combine only projections from the same revision. No transaction spans an IPC round trip.
async function assemble(request, call, u) {
  const params = new URLSearchParams(request.query)
  for (let n = 0; n < 4; n++) {
    const parts = await Promise.all(partitions.map((role) => call(role, { ...request, kind: 'part' })))
    if (!parts.every((p) => p.revision === parts[0].revision)) continue
    const data = Object.assign({}, ...parts.map((p) => p.data))
    if (request.section === 'feed') {
      const page = await call('club', { ...request, kind: 'snapshot', revision: parts[0].revision })
      if (page.changed) continue
      return packPage(data, page)
    }
    if (request.section === 'overview') return overview(data, request.now)
    if (request.section === 'metrics') return metrics(data, params, u)
    return selectView(data, u, request.section, params)
  }
  throw new Problem('数据正在更新，请重试', 409)
}
async function forward(db, role, r, call, u) {
  if (role === 'operations') can(staff(u))
  if (r.kind === 'drain') {
    can(lead(u))
    await call('scheduler')
    let count = 0,
      errors = 0
    for (let pass = 0; pass < 4; pass++) {
      const batch = await Promise.all(workerRoles.slice(1).map((x) => call(x)))
      const done = batch.reduce((n, v) => n + v.count, 0)
      errors += batch.reduce((n, v) => n + v.errors, 0)
      count += done
      if (!done) break
    }
    return { count, errors }
  }
  if (r.kind === 'identity') return call('club')
  if (r.kind === 'board') return call('club')
  if (r.kind === 'highlights') {
    const [chart, banners] = await Promise.all([call('club', { ...r, kind: 'board' }), call('catalog')])
    const joined = chart.items.filter((v) => v.joined)
    return {
      period: chart.period,
      joined,
      banners,
      recommended: chart.items.filter((v) => !v.joined).slice(0, 10),
      leaders: chart.items.slice(0, 10),
    }
  }
  if (['entities', 'search'].includes(r.kind)) return call('catalog')
  if (r.kind === 'home') return call(staff(u) ? 'catalog' : 'club')
  if (r.kind === 'detail') {
    if (
      ['discussion', 'personal', 'posts', 'news', 'moderation', 'keywords', 'stats', 'candidates'].includes(
        r.section,
      )
    )
      return call('discussion')
    if (['questions', 'registration', 'options', 'roster', 'activities'].includes(r.section))
      return call(staff(u) ? 'activities' : 'club')
    if (['groups', 'myGroups', 'subscriptions'].includes(r.section)) return call(staff(u) ? 'groups' : 'club')
    if (
      [
        'history',
        'blocks',
        'month',
        'members',
        'profile',
        'manage',
        'admins',
        'bans',
        'ledger',
        'badges',
        'rank',
        'tasks',
        'calendarStatus',
        'benefits',
        'inbox',
        'periods',
        'announcements',
      ].includes(r.section)
    )
      return call('club')
    return assemble(r, call, u)
  }
  if (r.kind === 'write') {
    const target = writer(r.op)
    if (role === 'gateway' && ['groups', 'activities'].includes(target)) return call('club')
    return call(target)
  }
  throw new Problem('请求不存在', 404)
}
export async function handle(db, role, r, call, trace) {
  const u = account(r.uid)
  if (['operations', 'gateway', 'conversation'].includes(role)) return forward(db, role, r, call, u)
  if (workerRoles.includes(role)) {
    can(r.kind === 'drain' && lead(u))
    return tick(db, role, r.now)
  }
  if (role === 'approval') {
    can(staff(u))
    if (r.op === 'decide') {
      const review = db.get('reviews', r.p.id)
      if (review.instance) {
        const p = {
          ...r.p,
          task: review.task,
          instance: review.instance,
          delivery: 'review-' + review.instance + '-' + u.id + '-' + r.p.verdict,
        }
        return call('catalog', { ...r, op: 'callback', p })
      }
    }
    return call('catalog', r)
  }
  switch (r.kind) {
    case 'identity': {
      const alias = new URLSearchParams(r.query).get('alias')
      if (alias) {
        can(staff(u))
        const item = db.one('SELECT * FROM identities WHERE alias=?', alias)
        check(item, '标识无效', 404)
        return item
      }
      return db.one('SELECT * FROM identities WHERE uid=?', u.id) ?? null
    }
    case 'board':
      return db.read(() => boards(db, u, r))
    case 'highlights':
      return db.read(() => highlights(db, u, r.now))
    case 'snapshot':
      return snapshot(db, u, r)
    case 'entities':
      return db.read(() => listCatalog(db, u, new URLSearchParams(r.query)))
    case 'search':
      return db.read(() => {
        const needle = (new URLSearchParams(r.query).get('q') ?? '').trim().toLowerCase()
        const hits = new Set(
          db.query('SELECT circle FROM search_index WHERE instr(terms,?)>0', needle).map((v) => v.circle),
        )
        return dashboard(db, u, r.now).circles.filter(
          (v) => hits.has(v.id) || [v.name, v.bio, v.entity].some((x) => x?.toLowerCase().includes(needle)),
        )
      })
    case 'detail': {
      if (role === 'club') {
        if (['questions', 'registration', 'options', 'roster', 'activities'].includes(r.section))
          return call('activities')
        if (['groups', 'myGroups', 'subscriptions'].includes(r.section)) return call('groups')
      }
      const params = new URLSearchParams(r.query)
      return db.read(() => {
        const parts =
          role === 'club'
            ? r.section === 'month'
              ? ['club', 'catalog']
              : r.section === 'manage'
                ? ['club', 'catalog', 'discussion']
                : ['club']
            : [role]
        const data = Object.assign(
          { entries: [], members: [], groups: [], wallet: {} },
          ...parts.map((k) => readPart(db, u, r.key, r.now, params.get('period') ?? 'week', k)),
        )
        if (['questions', 'roster', 'moderation', 'keywords', 'candidates'].includes(r.section)) {
          const c = db.get('circles', r.key)
          data.managing = manager(c, u)
          if (data.managing) data.words = c.words
        }
        return selectView(data, u, r.section, params)
      })
    }
    case 'part':
      return db.read(() => ({
        revision: db.revision(r.key),
        data: readPart(db, u, r.key, r.now, new URLSearchParams(r.query).get('period') ?? 'week', role),
      }))
    case 'home':
      return db.read(() => dashboard(db, u, r.now))
    case 'write': {
      const to = writer(r.op)
      if (role === 'club' && to !== role) return call(to)
      check(to === role || (role === 'catalog' && to === 'approval'), '无效调用', 400)
      db.trace = trace
      try {
        return perform(db, u, r.op, r.p, r.nonce, r.now)
      } finally {
        db.trace = null
      }
    }
    default:
      throw new Problem('请求类型无效')
  }
}
export function inline(db, role, r, trace) {
  return handle(db, role, r, (to, next = r) => inline(db, to, next, trace), trace)
}
