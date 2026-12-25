import { DatabaseSync } from 'node:sqlite'
import { id, check } from './core.mjs'

const collections = [
  'blocks',
  'campaigns',
  'placements',
  'links',
  'members',
  'admins',
  'groups',
  'entries',
  'activities',
  'bans',
  'inbox',
  'announcements',
  'calendar',
  'goods',
  'tasks',
  'badges',
  'benefits',
  'imports',
  'supporters',
  'ranks',
]
const library = new Set(['circles', 'reviews', 'jobs'])
function tableName(value) {
  check(library.has(value), '数据集合无效')
  return value
}

// Metadata stays small. Ordered collections are diffed by row to avoid rewriting the full circle.
function split(document) {
  const head = { ...document },
    parts = new Map()
  for (const key of collections) {
    const values = head[key] ?? []
    values.forEach((v, i) => {
      const ref = typeof v === 'object' ? (v.id ?? v.user) : v
      parts.set(key + '|' + ref, [key, ref, i, JSON.stringify(v)])
    })
    delete head[key]
  }
  for (const [uid, w] of Object.entries(head.wallets ?? {})) {
    const { ledger, signs, points, ...profile } = w
    parts.set('wallet|' + uid, ['wallet', uid, 0, JSON.stringify(profile)])
    for (const [type, values] of Object.entries({ ledger, signs, points })) {
      values.forEach((item, i) => {
        const key = uid + '/' + (item.id ?? item.key ?? item)
        parts.set(type + '|' + key, [type, key, i, JSON.stringify(item)])
      })
    }
  }
  delete head.wallets
  return { head, parts }
}

export class Store {
  constructor(file) {
    this.source = file
    this.trace = null
    this.cache = new Map()
    this.hits = 0
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS portions(circle TEXT,collection TEXT,ref TEXT,position INTEGER,data TEXT NOT NULL,PRIMARY KEY(circle,collection,ref));
      CREATE INDEX IF NOT EXISTS ordered_portions ON portions(circle,collection,position);
      CREATE TABLE IF NOT EXISTS stamps(circle TEXT PRIMARY KEY,revision INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS spans(seq INTEGER PRIMARY KEY,trace TEXT,actor TEXT,caller TEXT,service TEXT,method TEXT,pid INTEGER,at INTEGER,elapsed INTEGER,status INTEGER);
      CREATE INDEX IF NOT EXISTS trace_lookups ON spans(trace,seq);
      CREATE TABLE IF NOT EXISTS snapshots(id TEXT PRIMARY KEY,circle TEXT,viewer TEXT,expires INTEGER,content TEXT);
      CREATE TABLE IF NOT EXISTS signals(id TEXT PRIMARY KEY,topic TEXT,circle TEXT,actor TEXT,at INTEGER,trace TEXT,body TEXT);
      CREATE TABLE IF NOT EXISTS search_index(circle TEXT PRIMARY KEY, label TEXT, terms TEXT);
      CREATE TABLE IF NOT EXISTS event_sources(source TEXT PRIMARY KEY, payload TEXT, result TEXT);
      CREATE TABLE IF NOT EXISTS catalog_items(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS certificates(id TEXT PRIMARY KEY, owner TEXT, purpose TEXT, expires INTEGER, used INTEGER);
      CREATE TABLE IF NOT EXISTS ranking(circle TEXT,version INTEGER,created INTEGER,refs TEXT,PRIMARY KEY(circle,version));
      CREATE TABLE IF NOT EXISTS ticks(role TEXT PRIMARY KEY,at INTEGER);
      CREATE TABLE IF NOT EXISTS identities(uid TEXT PRIMARY KEY,alias TEXT UNIQUE,changed INTEGER,version INTEGER);
      CREATE TABLE IF NOT EXISTS checkpoints(role TEXT PRIMARY KEY, stamp INTEGER);
      CREATE TABLE IF NOT EXISTS callbacks(id TEXT PRIMARY KEY,body TEXT,result TEXT);
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS circles(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, actor TEXT, action TEXT, circle TEXT, target TEXT);
      CREATE TABLE IF NOT EXISTS receipts(actor TEXT, nonce TEXT, payload TEXT, response TEXT, PRIMARY KEY(actor,nonce));
      CREATE TABLE IF NOT EXISTS artwork(id TEXT PRIMARY KEY, owner TEXT, mime TEXT, bytes BLOB);
      CREATE TABLE IF NOT EXISTS accounts(token TEXT PRIMARY KEY, uid TEXT, expiry INTEGER);`)
  }
  migrate() {
    this.tx(() => {
      for (const row of this.query("SELECT data FROM circles WHERE json_type(data,'$.members') IS NOT NULL"))
        this.put('circles', JSON.parse(row.data))
      for (const c of this.list('circles')) this.index(c)
      for (const review of this.list('reviews'))
        if (!review.instance && review.state === 'pending')
          this.put('reviews', { ...review, instance: id(), task: id() })
      this.db.exec(
        "CREATE INDEX IF NOT EXISTS job_due ON jobs(json_extract(data,'$.status'),json_extract(data,'$.due'))",
      )
    })
  }
  revision(key) {
    return this.one('SELECT revision FROM stamps WHERE circle=?', key)?.revision ?? 0
  }
  read(fn) {
    if (this.db.isTransaction) return fn()
    this.db.exec('BEGIN')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  inflate(head) {
    if (head.members) return head
    const revision = this.revision(head.id)
    const cached = this.cache.get(head.id)
    if (!this.writing && cached && cached.revision === revision) {
      this.hits++
      return structuredClone(cached.data)
    }
    const circle = { ...head, wallets: {} }
    for (const k of collections) circle[k] = []
    for (const { collection: k, ref, data } of this.query(
      'SELECT * FROM portions WHERE circle=? ORDER BY collection,position',
      head.id,
    )) {
      const v = JSON.parse(data)
      if (collections.includes(k)) circle[k].push(v)
      else {
        const uid = ref.split('/')[0]
        const w = (circle.wallets[uid] ??= { ledger: [], points: [], signs: [] })
        if (k === 'wallet') Object.assign(w, v)
        else w[k].push(v)
      }
    }
    if (!this.writing) {
      if (this.cache.size >= 100) this.cache.delete(this.cache.keys().next().value)
      this.cache.set(head.id, { revision, data: structuredClone(circle) })
    }
    return circle
  }
  run(query, ...args) {
    return this.db.prepare(query).run(...args)
  }
  one(query, ...args) {
    return this.db.prepare(query).get(...args)
  }
  query(query, ...args) {
    return this.db.prepare(query).all(...args)
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    this.writing = true
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    } finally {
      this.writing = false
    }
  }
  list(table) {
    tableName(table)
    return this.read(() =>
      this.query('SELECT data FROM ' + table + ' ORDER BY rowid DESC').map((row) => {
        const data = JSON.parse(row.data)
        return table === 'circles' ? this.inflate(data) : data
      }),
    )
  }
  get(table, key) {
    tableName(table)
    check(typeof key === 'string', '缺少记录编号')
    return this.read(() => {
      const row = this.one('SELECT data FROM ' + table + ' WHERE id=?', key)
      check(row, '未找到对应记录', 404)
      const value = JSON.parse(row.data)
      return table === 'circles' ? this.inflate(value) : value
    })
  }
  put(table, row) {
    tableName(table)
    let data = row
    if (table === 'circles') {
      if (!this.db.isTransaction) return this.tx(() => this.put(table, row))
      const { head, parts } = split(row)
      data = head
      for (const old of this.query(
        'SELECT collection,ref,position,data FROM portions WHERE circle=?',
        row.id,
      )) {
        const k = old.collection + '|' + old.ref
        const next = parts.get(k)
        if (!next)
          this.run(
            'DELETE FROM portions WHERE circle=? AND collection=? AND ref=?',
            row.id,
            old.collection,
            old.ref,
          )
        else if (next[2] === old.position && next[3] === old.data) parts.delete(k)
      }
      const upsert = this.db.prepare(
        'INSERT INTO portions VALUES(?,?,?,?,?) ON CONFLICT(circle,collection,ref) DO UPDATE SET position=excluded.position,data=excluded.data',
      )
      for (const part of parts.values()) upsert.run(row.id, ...part)
      this.run('INSERT INTO stamps VALUES(?,1) ON CONFLICT(circle) DO UPDATE SET revision=revision+1', row.id)
      this.cache.delete(row.id)
    }
    this.run(
      'INSERT INTO ' + table + '(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      row.id,
      JSON.stringify(data),
    )
    return row
  }
  index(c) {
    const terms = [
      c.name,
      c.type,
      c.bio,
      c.fanName,
      ...(c.links ?? []),
      ...c.calendar.map((v) => v.title),
      ...c.goods.filter((v) => v.available).map((v) => v.title),
    ]
    this.run('INSERT OR REPLACE INTO search_index VALUES(?,?,?)', c.id, c.name, terms.join(' ').toLowerCase())
  }
  emit(topic, circle, actor, at, data, consumers) {
    const key = id()
    this.run(
      'INSERT INTO signals VALUES(?,?,?,?,?,?,?)',
      key,
      topic,
      circle,
      actor,
      at,
      this.trace ?? null,
      JSON.stringify(data),
    )
    for (const type of consumers) this.enqueue(circle, type, { ...data, event: key }, at, key + '-' + type)
    return key
  }
  span(trace, actor, caller, service, method, pid, at, elapsed, status) {
    this.run(
      'INSERT INTO spans(trace,actor,caller,service,method,pid,at,elapsed,status) VALUES(?,?,?,?,?,?,?,?,?)',
      trace,
      actor,
      caller,
      service,
      method,
      pid,
      at,
      elapsed,
      status,
    )
  }
  enqueue(circle, type, input, due, key = id()) {
    this.run(
      'INSERT OR IGNORE INTO jobs(id,data) VALUES (?,?)',
      key,
      JSON.stringify({ id: key, circle, type, input, due, trace: this.trace, tries: 0, status: 'waiting' }),
    )
  }
  log(now, actor, action, circle = '', target = '') {
    this.run(
      'INSERT INTO audit(at,actor,action,circle,target) VALUES (?,?,?,?,?)',
      now,
      actor,
      action,
      circle,
      target,
    )
  }
  perform(actor, nonce, payload, fn) {
    return this.tx(() => {
      const body = JSON.stringify(payload)
      if (nonce) {
        check(/^[a-zA-Z0-9_-]{1,90}$/.test(nonce), '请求编号无效')
        const hit = this.one('SELECT * FROM receipts WHERE actor=? AND nonce=?', actor, nonce)
        if (hit) {
          check(hit.payload === body, '请求编号已用于其他操作', 409)
          return JSON.parse(hit.response)
        }
      }
      const data = fn() ?? { ok: true }
      if (nonce) this.run('INSERT INTO receipts VALUES (?,?,?,?)', actor, nonce, body, JSON.stringify(data))
      return data
    })
  }
  close() {
    this.db.close()
  }
}
