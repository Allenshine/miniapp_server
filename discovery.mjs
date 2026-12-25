import { choose, day, month, visible } from './core.mjs'
import { heat } from './engagement.mjs'
import { active, programme } from './programs.mjs'

export function boards(db, u, { query, now }) {
  const q = new URLSearchParams(query)
  const period = choose(q.get('period') ?? 'week', ['day', 'week', 'month', 'all'])
  const today = day(now)
  const offset = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7
  const start = { day: today, week: day(now, -offset), month: month(now) + '-01', all: '' }[period]
  const items = db
    .list('circles')
    .filter((c) => visible(c, u) && c.status !== 'offline' && (!q.has('type') || q.get('type') === c.type))
    .map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      type: c.type,
      score: heat(c, start),
      joined: c.members.includes(u.id),
      members: c.members.length,
    }))
    .sort((a, b) => b.score - a.score || b.members - a.members || a.id.localeCompare(b.id))
    .map((item, i) => ({ ...item, rank: i + 1 }))
  return { period, start, items }
}
export function highlights(db, u, now) {
  return db
    .list('circles')
    .filter((c) => visible(c, u) && c.status !== 'offline')
    .flatMap((c) =>
      programme(c, u, now)
        .placements.filter((v) => v.kind === 'banner' && active(v, now))
        .map((v) => ({ circle: c.id, title: v.title, details: v.details, position: v.position })),
    )
    .sort((a, b) => a.position - b.position)
}
