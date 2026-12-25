import { can, check, choose, id, num, visible, day } from './core.mjs'
import { isPublished, rankEntries } from './community.mjs'
import { active } from './programs.mjs'

function groups(c, u, now) {
  const rows = new Map()
  const add = (type, v) => rows.set(type + ':' + v.id, { type, id: v.id })
  for (const e of c.entries) if (isPublished(c, e)) add('entry', e)
  for (const a of c.activities) if (!a.cancelled && a.end > now) add('activity', a)
  for (const g of c.groups) if (g.status === 'live') add('group', g)
  for (const v of c.placements ?? [])
    if (
      active(v, now) &&
      (v.audience === 'all' || (v.audience === 'joined' ? c.members : c.supporters).includes(u.id))
    )
      add('placement', v)
  for (const v of c.campaigns ?? []) if (active(v, now)) add('campaign', v)
  return rows
}
// An opt-in local ranker. Affinity comes from text the viewer explicitly liked.
function personal(c, u, entries, now) {
  const cfg = c.policy
  if (!cfg || now < cfg.start || now >= cfg.end) return []
  let bucket = 0
  for (const ch of c.id + '/' + u.id) bucket = (bucket * 31 + ch.codePointAt(0)) % 100
  if (bucket >= cfg.exposure) return []
  const tokens = (e) => {
    const words = (e.title + ' ' + e.body).toLowerCase().match(/[\p{Script=Han}]|[\p{L}\d]+/gu) ?? []
    return new Set(words)
  }
  const signals = new Map()
  for (const e of entries.filter((v) => v.likes.includes(u.id)))
    for (const word of tokens(e)) signals.set(word, 1 + (signals.get(word) ?? 0))
  if (!signals.size) return []
  return entries
    .filter((e) => !e.parent && !e.likes.includes(u.id))
    .map((e) => {
      const words = tokens(e)
      const score = [...words].reduce((s, t) => s + (signals.get(t) ?? 0), 0) / Math.sqrt(words.size || 1)
      return { key: e.id, score }
    })
    .filter((v) => v.score > 0)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .slice(0, cfg.prefix)
    .map((v) => v.key)
}
function plan(c, u, now, mode, allowed) {
  const entries = c.entries.filter((e) => allowed.has('entry:' + e.id))
  const byDate = (a, b) => b.created - a.created || a.id.localeCompare(b.id)
  const refs = (rows) => rows.map((e) => 'entry:' + e.id)
  if (mode !== 'mixed') {
    const filter = {
      mine: (e) => e.user === u.id,
      latest: (e) => !e.parent,
      discussion: (e) => !!e.parent,
      video: (e) => e.kind === 'video',
      host: (e) => e.user === c.owner,
    }
    return { refs: refs(entries.filter(filter[mode]).sort(byDate)), source: mode }
  }
  const priority = c.selection?.until > now ? c.selection.refs.filter((key) => allowed.has('entry:' + key)) : []
  const matches = personal(c, u, entries, now)
  const baseline = c.ranks.length ? c.ranks : rankEntries(c, now)
  const order = new Map([...new Set([...priority, ...matches, ...baseline])].map((key, i) => [key, i]))
  const byWeight = (a, b) =>
    (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity) ||
    Number(b.featured) - Number(a.featured) ||
    b.likes.length - a.likes.length ||
    byDate(a, b)
  const pinned = entries.filter((v) => v.pin).sort((a, b) => b.pin.at - a.pin.at)
  const articles = entries.filter((v) => !v.pin && !v.parent).sort(byWeight)
  const replies = entries.filter((v) => !v.pin && v.parent).sort(byWeight)
  const body = []
  for (let i = 0, j = 0; i < articles.length || j < replies.length;) {
    if (i < articles.length) body.push(articles[i++])
    if (j < replies.length) body.push(replies[j++])
  }
  const out = refs(body)
  const cards = [...allowed.keys()].filter((k) => !k.startsWith('entry:') && !k.startsWith('placement:'))
  cards.forEach((v, i) => out.splice(Math.min(out.length, 2 + i * (c.policy?.interval ?? 4)), 0, v))
  for (const v of (c.placements ?? [])
    .filter((x) => allowed.has('placement:' + x.id))
    .sort((a, b) => b.position - a.position))
    out.splice(v.position, 0, 'placement:' + v.id)
  return {
    refs: [...refs(pinned), ...out],
    source: priority.length ? 'editor' : matches.length ? 'affinity' : c.ranks.length ? 'version' : 'fallback',
  }
}
export function snapshot(db, u, r) {
  const q = new URLSearchParams(r.query)
  const limit = num(Number(q.get('limit') ?? 12), 1, 60)
  const mode = choose(q.get('mode') ?? 'mixed', ['mixed', 'latest', 'mine', 'discussion', 'video', 'host'])
  const { key, now } = r
  return db.tx(() => {
    if (db.revision(key) !== r.revision) return { changed: true }
    const c = db.get('circles', key)
    can(visible(c, u))
    const allowed = groups(c, u, now)
    let data,
      index = 0,
      token
    if (q.has('cursor')) {
      const match = /^([a-f0-9]{20})\.(\d+)$/.exec(q.get('cursor'))
      check(match, '分页参数不正确')
      token = match[1]
      const row = db.one('SELECT * FROM snapshots WHERE id=? AND viewer=? AND circle=?', token, u.id, c.id)
      check(row && row.expires > now, '列表已过期，请刷新', 410)
      data = JSON.parse(row.content)
      check(data.mode === mode, '请使用相同的筛选条件')
      index = num(Number(match[2]), 0, data.refs.length)
    } else {
      token = id()
      data = { ...plan(c, u, now, mode, allowed), mode, version: c.rankVersion ?? 0 }
      db.run('INSERT INTO snapshots VALUES(?,?,?,?,?)', token, key, u.id, now + 900000, JSON.stringify(data))
    }
    const rows = []
    while (index < data.refs.length && rows.length < limit) {
      const ent = allowed.get(data.refs[index++])
      if (ent) rows.push(ent)
    }
    return {
      rows,
      mode,
      source: data.source,
      version: data.version,
      next: index < data.refs.length ? token + '.' + index : null,
    }
  })
}
export function packPage(d, page) {
  const { rows, ...meta } = page
  const sections = {
    entry: d.entries,
    placement: d.placements,
    group: d.groups,
    campaign: d.campaigns,
    activity: d.activities,
  }
  const items = rows.map(({ type, id }) => {
    const row = sections[type].find((v) => v.id === id)
    check(row, '找不到卡片', 409)
    if (type === 'activity') {
      const { registrations, ...clean } = row
      return { type, data: clean }
    }
    return { type, data: row }
  })
  return { ...meta, items }
}
export function overview(d, now) {
  const list = d.entries.filter((v) => v.state === 'published' && !v.hidden)
  return {
    headline: list.filter((e) => ['appearance', 'news'].includes(e.kind)),
    music: list.filter((e) => e.kind === 'song'),
    albums: d.placements.filter((v) => v.kind === 'album' && active(v, now)),
    live: d.placements.filter((v) => v.kind === 'live' && active(v, now)),
    upcoming: d.calendar.filter((v) => v.when >= now),
    benefits: d.benefits,
    groups: d.groups.filter((g) => g.status === 'live'),
    supported: d.supported,
    campaigns: d.campaigns.filter((v) => active(v, now)),
    tabs: d.tabs,
    sections: [...new Set(list.map((e) => e.kind))],
  }
}
export function metrics(d, q, u) {
  const cycle = q.get('month')
  check(!cycle || /^\d{4}-(0[1-9]|1[012])$/.test(cycle), '月份无效')
  const uid = q.get('user') || u.id
  can(uid === u.id || d.managing)
  const rows = d.entries.filter(
    (e) => !e.parent && e.user === uid && (!cycle || day(e.created).startsWith(cycle)),
  )
  const live = rows.filter((e) => e.state === 'published' && !e.hidden)
  return {
    user: uid,
    submitted: rows.length,
    published: live.length,
    likes: live.reduce((n, e) => n + e.likes, 0),
    videos: live.filter((e) => e.kind === 'video').length,
  }
}
