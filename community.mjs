import {
  can,
  check,
  staff,
  manager,
  account,
  band,
  choose,
  str,
  asset,
  find,
  score,
  requireMember,
  cleanContent,
  id,
  notify,
  undoAllowed,
} from './core.mjs'

function deliver(ctx, e) {
  const { c, now, db } = ctx
  e.state = 'published'
  e.published = now
  if (!staff(account(e.user))) {
    score(c, e.user, now, e.parent ? 'comment' : 'post', e.parent ? 2 : 10, e.id)
    db.enqueue(c.id, 'recognize', { user: e.user }, now)
  }
  db.emit(
    e.parent ? 'reply.created' : 'entry.created',
    c.id,
    e.user,
    now,
    { entry: e.id },
    e.parent ? ['rank', 'reply'] : ['rank'],
  )
}
export function isPublished(c, e) {
  if (e.state !== 'published' || e.hidden) return false
  if (!e.parent) return true
  const root = c.entries.find((r) => r.id === e.parent)
  return Boolean(root && !root.hidden && root.state === 'published')
}
function submit(ctx) {
  const { c, u, p, now, db } = ctx
  const kind = choose(p.kind, ['post', 'video', 'news', 'comment', 'song', 'appearance'])
  if (kind === 'news' || kind === 'appearance') can(manager(c, u))
  else if (!staff(u)) requireMember(ctx)
  if (!manager(c, u))
    can(c.switches?.[kind === 'comment' ? 'commenting' : 'posting'] !== false, '圈主已暂停此功能')
  if (kind === 'comment') {
    const parent = find(c.entries, p.parent)
    check(!parent.parent && isPublished(c, parent), '当前内容不可评论')
  }
  const media = str(p.media ?? '', 40, 0)
  if (media) asset(db, media, u, 'image')
  const attachment = str(p.attachment ?? '', 40, 0)
  if (attachment) {
    check(kind === 'video' || kind === 'song', '当前分类不支持音视频附件')
    asset(db, attachment, u, kind === 'video' ? 'video' : 'audio')
  }
  const e = {
    id: id(),
    kind,
    user: u.id,
    created: now,
    body: cleanContent(c, p.body),
    media,
    attachment,
    parent: kind === 'comment' ? p.parent : null,
    title: str(p.title ?? '', 64, kind === 'news' ? 1 : 0),
    state: 'pending',
    likes: [],
    pin: null,
    hidden: null,
    featured: false,
  }
  c.entries.unshift(e)
  if (manager(c, u) || !c.reviewPosts || e.parent) deliver(ctx, e)
  return e
}
function react(ctx) {
  requireMember(ctx)
  const { c, p, u, now, db } = ctx
  const e = find(c.entries, p.id)
  check(isPublished(c, e), '该内容暂不可见', 404)
  const active = choose(p.active, [true, false])
  if (active && !e.likes.includes(u.id)) {
    e.likes.push(u.id)
    if (e.user !== u.id) notify(c, e.user, u.name + ' 赞了你的内容', now, 'like:' + e.id + u.id)
  }
  if (!active) e.likes = e.likes.filter((user) => user !== u.id)
  db.enqueue(c.id, 'rank', {}, now)
  return { count: e.likes.length }
}
function moderate(ctx) {
  const { c, u, p, now, db } = ctx
  const e = find(c.entries, p.id)
  if (p.mode === 'remove') {
    can(e.user === u.id, '只能删除自己发布的内容')
    e.state = 'removed'
    e.pin = null
    db.enqueue(c.id, 'rank', {}, now)
    return
  }
  can(manager(c, u))
  if (p.mode === 'publish' || p.mode === 'reject') {
    check(e.state === 'pending', '内容已经审核', 409)
    if (p.mode === 'publish') deliver(ctx, e)
    else {
      e.state = 'rejected'
      e.reason = str(p.reason, 120)
    }
    notify(c, e.user, e.reason ? '投稿未通过，' + e.reason : '投稿已通过审核', now)
    return
  }
  check(e.state === 'published', '该内容尚未发布')
  const mode = choose(p.mode, ['pin', 'unpin', 'hide', 'show', 'feature', 'unfeature'])
  if (mode === 'feature' || mode === 'unfeature') {
    can(staff(u))
    e.featured = mode === 'feature'
  } else {
    const field = ['pin', 'unpin'].includes(mode) ? 'pin' : 'hidden'
    if (e[field]) undoAllowed(c, u, e[field])
    const apply = ['pin', 'hide'].includes(mode)
    check(Boolean(e[field]) !== apply, '操作与当前状态冲突', 409)
    if (mode === 'pin') check(!e.hidden, '请先恢复可见')
    e[field] = apply ? { actor: u.id, side: band(c, u), at: now } : null
    if (field === 'hidden') notify(c, e.user, apply ? '你发布的一条内容已被隐藏' : '内容已恢复显示', now)
  }
  db.enqueue(c.id, 'rank', {}, now)
}
function group(ctx) {
  const { c, u, p, now, db } = ctx
  if (p.mode === 'bind') {
    can(manager(c, u))
    const ref = str(p.ref, 64)
    check(!c.groups.some((g) => g.ref === ref), '群聊已经绑定', 409)
    const g = {
      id: id(),
      name: str(p.name, 40),
      owner: u.id,
      ref,
      status: staff(u) ? 'live' : 'pending',
      subscribers: [],
      synced: null,
    }
    c.groups.push(g)
    db.enqueue(c.id, 'group', { id: g.id }, now)
    return g
  }
  const g = find(c.groups, p.id)
  if (['follow', 'unfollow'].includes(p.mode)) {
    requireMember(ctx)
    check(g.status === 'live', '群聊尚未开放')
    g.subscribers = g.subscribers.filter((v) => v !== u.id)
    if (p.mode === 'follow') g.subscribers.push(u.id)
  } else if (p.mode === 'unbind') {
    can(staff(u) || u.id === g.owner || u.id === c.owner)
    c.groups.splice(c.groups.indexOf(g), 1)
  } else {
    can(staff(u))
    check(g.status === 'pending', '群聊已经审核', 409)
    g.status = choose(p.mode, ['approve', 'reject']) === 'approve' ? 'live' : 'rejected'
    notify(c, g.owner, '群聊「' + g.name + '」' + (g.status === 'live' ? '已开放' : '未通过审核'), now)
  }
  db.enqueue(c.id, 'group', { id: g.id }, now)
}
function ingest(ctx) {
  const { c, u, p, now, db } = ctx
  can(staff(u))
  const key = str(p.sourceId, 64)
  const source = choose(p.source, ['reply', 'song', 'video', 'group'])
  const ref = source + '-' + key
  check(!c.imports.includes(ref), '已接收该事件', 409)
  const user = account(p.user)
  check(c.members.includes(user.id), '来源成员未加入')
  const body = cleanContent(c, p.body, source === 'group' ? 40 : 1800)
  if (source === 'reply') find(c.entries, p.parent)
  if (source === 'group') find(c.groups, p.group)
  const job = id()
  c.imports.push(ref)
  db.enqueue(c.id, 'ingest', { source, user: user.id, body, parent: p.parent, group: p.group }, now, job)
  return { id: job }
}
export function processImport(ctx, p) {
  if (p.source === 'group') {
    const g = find(ctx.c.groups, p.group)
    g.name = p.body
    g.synced = ctx.now
  } else {
    const kind = p.source === 'reply' ? 'comment' : p.source
    submit({ ...ctx, u: account(p.user), p: { ...p, kind } })
  }
}
export function rankEntries(c, now) {
  const rows = c.entries.filter((e) => !e.parent && isPublished(c, e))
  const replies = new Map()
  for (const e of c.entries)
    if (e.parent && isPublished(c, e)) replies.set(e.parent, (replies.get(e.parent) ?? 0) + 1)
  const weight = (e) =>
    (1 + e.likes.length * 2 + (replies.get(e.id) ?? 0) * 3 + Number(e.featured) * 5) /
    Math.pow(1 + Math.max(0, now - e.created) / 3600000, 0.7)
  return rows
    .sort((a, b) => Number(!!b.pin) - Number(!!a.pin) || weight(b) - weight(a) || b.created - a.created)
    .map((e) => e.id)
}
export const community = {
  submit,
  react,
  moderate,
  group,
  ingest,
  candidates(ctx) {
    can(staff(ctx.u))
    const { items } = ctx.p
    check(Array.isArray(items) && items.length && items.length <= 100, '请提交 1 至 100 条候选内容')
    return items.map((row) => {
      check(row && typeof row === 'object', '候选格式无效')
      const ref = str(row.reference, 70)
      const old = ctx.c.entries.find((e) => e.reference === ref)
      if (old) {
        check(old.kind === row.kind && old.body === cleanContent(ctx.c, row.body), '候选内容冲突', 409)
        return { id: old.id, created: false }
      }
      choose(row.kind, ['post', 'news', 'video', 'song', 'appearance'])
      const next = submit({ ...ctx, p: row })
      next.reference = ref
      return { id: next.id, created: true }
    })
  },
  batchModerate(ctx) {
    const { p } = ctx
    check(Array.isArray(p.ids) && p.ids.length && p.ids.length <= 100, '请选中 1 至 100 条内容')
    can(manager(ctx.c, ctx.u))
    for (const key of new Set(p.ids)) moderate({ ...ctx, p: { ...p, id: key } })
  },
}
