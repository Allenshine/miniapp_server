import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { account, accounts, can, check, id, visible, manager, oneDay, Problem, staff, lead } from './core.mjs'
import { actions } from './service.mjs'
import { entrypoint, inline } from './routes.mjs'

import { ticketSVG } from './ticket.mjs'
const files = new Map([
  ['/', 'index.html'],
  ['/style.css', 'style.css'],
  ['/ui.js', 'ui.js'],
  ['/panels.js', 'panels.js'],
  ['/forms.js', 'forms.js'],
  ['/monitor.js', 'monitor.js'],
])
const mime = { html: 'text/html', css: 'text/css', js: 'text/javascript' }
function send(res, code, data, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type })
  res.end(type.startsWith('application/json') ? JSON.stringify(data) : data)
}
async function body(req, limit = 256 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    check(size <= limit, '上传内容过大', 413)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
async function input(req) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', '请求需使用 JSON', 415)
  const data = await body(req)
  try {
    const value = JSON.parse(data.toString())
    check(value && typeof value === 'object' && !Array.isArray(value), '请求体格式错误')
    return value
  } catch {
    throw new Problem('JSON 格式错误')
  }
}
function poster(c) {
  const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 960" width="720" height="960">
  <rect width="720" height="960" fill="${c.color}"/>
  <g fill="none" stroke="white" opacity=".55" transform="rotate(-22 360 370)">
  ${Array.from({ length: 16 }, (_, i) => `<ellipse cx="360" cy="370" rx="${118 + 14 * i}" ry="${105 + 4 * i}"/>`).join('')}</g>
  <circle cx="365" cy="364" r="65" fill="white"/><circle cx="585" cy="208" r="19" fill="#ffcc80"/>
  <g fill="white" font-family="sans-serif"><text x="48" y="80" font-weight="700" font-size="32">ORBIT / 星屿</text>
  <text x="48" y="735" font-size="${Math.min(66, 620 / c.name.length)}" font-weight="700">${esc(c.name)}</text>
  <text x="48" y="804" font-size="28">${esc(c.bio.slice(0, 20))}</text>
  <text x="48" y="894" font-size="24">${c.members.length} 位${esc(c.fanName)}在这里相遇</text></g></svg>`
}
function storeMedia(db, req, user, mime, data) {
  const certificate = req.headers['x-upload-key']
  return db.tx(() => {
    if (certificate !== undefined) {
      const result = db.run(
        'UPDATE certificates SET used=1 WHERE id=? AND owner=? AND purpose=? AND expires>? AND used=0',
        certificate,
        user.id,
        mime.startsWith('image/') ? 'image' : 'clip',
        Date.now(),
      )
      can(result.changes === 1, '上传凭证已失效')
    }
    const key = id()
    db.run('INSERT INTO artwork VALUES (?,?,?,?)', key, user.id, mime, data)
    return { id: key }
  })
}
async function upload(db, req, user, clip) {
  if (clip) {
    const data = await body(req, 24 * 1024 * 1024)
    const mime = req.headers['content-type']
    const mark = data.toString('ascii', 0, 4)
    const valid = {
      'video/mp4': data.toString('ascii', 4, 8) === 'ftyp',
      'video/webm': data.subarray(0, 4).toString('hex') === '1a45dfa3',
      'audio/mpeg': mark.startsWith('ID3') || (data[0] === 255 && (data[1] & 224) === 224),
      'audio/wav': mark === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE',
      'audio/mp4': data.toString('ascii', 4, 8) === 'ftyp',
    }
    check(valid[mime] === true && data.length > 24, '请选择 MP4、WebM、MP3、M4A 或 WAV 文件', 415)
    return storeMedia(db, req, user, mime, data)
  }
  const raw = await body(req, 2 * 1024 * 1024)
  const format = raw.subarray(0, 8).toString('hex')
  const type =
    format === '89504e470d0a1a0a'
      ? 'image/png'
      : format.startsWith('ffd8ff')
        ? 'image/jpeg'
        : raw.toString('ascii', 0, 4) === 'RIFF' && raw.toString('ascii', 8, 12) === 'WEBP'
          ? 'image/webp'
          : null
  check(type && type === req.headers['content-type'] && raw.length > 24, '请选择 PNG、JPEG 或 WebP 图片', 415)
  return storeMedia(db, req, user, type, raw)
}
function sendClip(req, res, row) {
  const size = row.bytes.length
  res.setHeader('Accept-Ranges', 'bytes')
  const range = req.headers.range
  if (!range) {
    res.setHeader('Content-Length', size)
    return send(res, 200, row.bytes, row.mime)
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(range)
  check(m && (m[1] || m[2]), '范围无效', 416)
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1
  if (start > end || start >= size) {
    res.setHeader('Content-Range', 'bytes */' + size)
    throw new Problem('超出范围', 416)
  }
  res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
  res.setHeader('Content-Length', end - start + 1)
  return send(res, 206, row.bytes.subarray(start, end + 1), row.mime)
}
function imageAllowed(db, key, user) {
  const row = db.one('SELECT * FROM artwork WHERE id=?', key)
  check(row, '图片不存在', 404)
  if (row.owner === user.id || staff(user)) return row
  can(
    db
      .list('circles')
      .some(
        (c) =>
          visible(c, user) &&
          (c.background === key ||
            c.activities.some(
              (a) =>
                a.cover === key ||
                (manager(c, user) &&
                  a.registrations.some((r) => r.material === key && r.state !== 'cancelled')),
            ) ||
            c.entries.some(
              (e) =>
                (e.media === key || e.attachment === key) &&
                e.state === 'published' &&
                !e.hidden &&
                (!e.parent || c.entries.some((p) => p.id === e.parent && p.state === 'published' && !p.hidden)),
            )),
      ),
  )
  return row
}
export function serverFor(db, mesh = null) {
  return createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const host = req.headers.host
      can(/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host), '仅限本机访问')
      can(!req.headers.origin || req.headers.origin === 'http://' + host, '来源不匹配')
      const { pathname: path, searchParams: q } = new URL(req.url, 'http://' + host)
      const method = req.method
      const get = method === 'GET',
        post = method === 'POST'
      check(get || post, '请求方法无效', 405)
      const ok = (data) => send(res, 200, data)
      if (get && files.has(path)) {
        const name = files.get(path)
        return send(
          res,
          200,
          readFileSync(new URL('./public/' + name, import.meta.url)),
          mime[name.split('.')[1]] + '; charset=utf-8',
        )
      }
      if (get && path === '/health') {
        const healthy = !mesh || mesh.info().every((p) => p.ready)
        return send(res, healthy ? 200 : 503, { ok: healthy })
      }
      if (get && path === '/api/accounts') return ok(accounts)
      const token = req.headers.cookie?.match(/(?:^|;\s*)orbit=([a-f0-9]+)/)?.[1] ?? ''
      const now = Date.now()
      if (post && path === '/api/login') {
        const user = account((await input(req)).user)
        const sid = randomBytes(32).toString('hex')
        db.tx(() => {
          db.run('DELETE FROM accounts WHERE token=? OR expiry<=?', token, now)
          db.run('INSERT INTO accounts VALUES (?,?,?)', sid, user.id, now + oneDay)
        })
        res.setHeader('Set-Cookie', 'orbit=' + sid + '; HttpOnly; Path=/; SameSite=Strict; Max-Age=86400')
        return ok(user)
      }
      const session = db.one('SELECT uid FROM accounts WHERE token=? AND expiry>?', token, now)
      if (get && path === '/api/session') return ok({ user: session?.uid ?? null })
      check(session, '请先选择演示身份', 401)
      const user = account(session.uid)
      const trace = id()
      res.setHeader('X-Trace-Id', trace)
      const invoke = (r) => {
        const request = { ...r, uid: user.id, now, query: r.params ?? q.toString() }
        const role = entrypoint(user, request)
        return mesh ? mesh.call(role, request, trace) : inline(db, role, request, trace)
      }
      const home = () => invoke({ kind: 'home' })
      if (get && path === '/api/system') {
        can(staff(user))
        const selected = q.get('trace')
        const spans = selected
          ? db.query('SELECT * FROM spans WHERE trace=? ORDER BY seq', selected)
          : db.query('SELECT * FROM spans ORDER BY seq DESC LIMIT 120')
        const signals = db.query('SELECT topic,circle,actor,at,trace FROM signals ORDER BY rowid DESC LIMIT 30')
        return ok({ services: mesh?.info() ?? [], spans, signals, ticks: db.query('SELECT * FROM ticks') })
      }
      if (post && path === '/api/session/renew') {
        await input(req)
        const sid = randomBytes(32).toString('hex')
        check(
          db.run('UPDATE accounts SET token=?,expiry=? WHERE token=?', sid, now + oneDay, token).changes,
          '会话已失效',
          401,
        )
        res.setHeader('Set-Cookie', 'orbit=' + sid + '; HttpOnly; Path=/; SameSite=Strict; Max-Age=86400')
        return ok(user)
      }
      if (post && path === '/api/logout') {
        await input(req)
        db.run('DELETE FROM accounts WHERE token=?', token)
        res.setHeader('Set-Cookie', 'orbit=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
        return ok({ ok: true })
      }
      if (get && path === '/api/identity') return ok(await invoke({ kind: 'identity' }))
      if (get && path === '/api/home') return ok(await home())
      if (get && path === '/api/board') return ok(await invoke({ kind: 'board' }))
      if (get && path === '/api/highlights') return ok(await invoke({ kind: 'highlights' }))
      if (get && path === '/api/entities') return ok(await invoke({ kind: 'entities' }))
      if (get && path === '/api/search') return ok(await invoke({ kind: 'search' }))
      if (get && path === '/api/videos') {
        const keys = [...new Set((q.get('ids') ?? '').split(',').filter(Boolean))]
        check(keys.length && keys.length <= 25, '请选择 1 至 25 个圈子')
        const pool = (await home()).circles
        const allowed = keys.filter((k) => pool.some((c) => c.id === k))
        return ok(
          await Promise.all(
            allowed.map(async (key) => {
              const page = await invoke({ kind: 'detail', key, section: 'feed', params: 'mode=video&limit=20' })
              return { circle: key, items: page.items.map((v) => v.data) }
            }),
          ),
        )
      }
      if (get && path === '/api/actions') return ok(actions)
      if (get && path === '/api/discover') {
        const list = (await home()).circles
        return ok({
          joined: list.filter((c) => c.joined),
          recommended: list.filter((c) => !c.joined && c.status === 'live').slice(0, 10),
          hot: list.filter((c) => c.status === 'live').slice(0, 10),
        })
      }
      if (get && path === '/api/bundle') {
        const keys = [...new Set((q.get('ids') ?? '').split(',').filter(Boolean))]
        check(keys.length > 0 && keys.length <= 25, '需要 1 至 25 个圈子编号')
        const pool = (await home()).circles
        return ok(keys.flatMap((k) => pool.filter((c) => c.id === k)))
      }
      if (get && path === '/api/me') {
        const circles = (await home()).circles.filter((c) => c.joined)
        const joined = await Promise.all(circles.map((c) => invoke({ kind: 'detail', key: c.id })))
        return ok({
          user,
          circles,
          posts: joined.flatMap((c) =>
            c.entries.filter((v) => v.user === user.id).map((v) => ({ ...v, circle: c.id })),
          ),
          groups: joined.flatMap((c) =>
            c.groups.filter((g) => g.following).map((v) => ({ ...v, circle: c.id })),
          ),
          messages: joined
            .flatMap((c) => c.inbox.map((m) => ({ ...m, circle: c.id })))
            .sort((a, b) => b.created - a.created),
        })
      }
      if (get && path === '/api/circles') {
        const needle = (q.get('q') ?? '').trim().toLowerCase()
        return ok(
          (await home()).circles.filter(
            (c) =>
              (!q.has('joined') || c.joined) &&
              (!q.has('type') || c.type === q.get('type')) &&
              [c.name, c.bio, c.entity, c.id].some((v) => v?.toLowerCase().includes(needle)),
          ),
        )
      }
      if (post && path === '/api/uploads') {
        const { purpose } = await input(req)
        check(['image', 'clip'].includes(purpose), '素材类型错误')
        const key = id(),
          expires = now + 300000
        db.run('INSERT INTO certificates VALUES(?,?,?,?,0)', key, user.id, purpose, expires)
        return ok({ key, expires, path: purpose === 'image' ? '/api/images' : '/api/clips' })
      }
      if (post && (path === '/api/images' || path === '/api/clips'))
        return ok(await upload(db, req, user, path === '/api/clips'))
      const img = path.match(/^\/api\/(?:images|clips)\/([a-z0-9]+)$/)
      if (get && img) {
        const row = imageAllowed(db, img[1], user)
        if (!row.mime.startsWith('image/')) return sendClip(req, res, row)
        return send(res, 200, row.bytes, row.mime)
      }
      const match = path.match(/^\/api\/circles\/([\w-]+)(?:\/([\w-]+))?$/)
      if (get && match) {
        if (match[2] === 'pass') {
          const reg = await invoke({ kind: 'detail', key: match[1], section: 'registration' })
          can(reg?.ticket && !reg.checked && (!reg.expires || reg.expires > now), '请刷新凭证')
          return send(res, 200, ticketSVG(reg.ticket), 'image/svg+xml')
        }
        if (match[2] === 'poster') {
          const circle = db.get('circles', match[1])
          can(visible(circle, user))
          return send(res, 200, poster(circle), 'image/svg+xml')
        }
        return ok(await invoke({ kind: 'detail', key: match[1], section: match[2] }))
      }
      if (post && path === '/api/drain') {
        can(lead(user))
        await input(req)
        return ok(await invoke({ kind: 'drain' }))
      }
      const action = path.match(/^\/api\/actions\/([a-zA-Z]+)$/)
      if (post && action) {
        const payload = await input(req)
        return ok(
          await invoke({ kind: 'write', op: action[1], p: payload, nonce: req.headers['idempotency-key'] }),
        )
      }
      throw new Problem('路径不存在', 404)
    } catch (error) {
      if (!error.status) console.error(error)
      const status = error.status ?? 500
      const code =
        {
          400: 'INVALID',
          401: 'SESSION',
          403: 'DENIED',
          404: 'MISSING',
          409: 'CONFLICT',
          410: 'EXPIRED',
          413: 'TOO_LARGE',
          415: 'MEDIA',
          416: 'RANGE',
          503: 'UNAVAILABLE',
          504: 'TIMEOUT',
        }[status] ?? 'ERROR'
      send(res, status, {
        code,
        error: error.status ? error.message : '服务暂不可用',
        trace: res.getHeader('X-Trace-Id'),
      })
    }
  })
}
