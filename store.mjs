import { DatabaseSync } from 'node:sqlite'
import { id, check, find } from './core.mjs'

export class Store {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS circles(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, actor TEXT, action TEXT, circle TEXT, target TEXT);
      CREATE TABLE IF NOT EXISTS receipts(actor TEXT, nonce TEXT, payload TEXT, response TEXT, PRIMARY KEY(actor,nonce));
      CREATE TABLE IF NOT EXISTS artwork(id TEXT PRIMARY KEY, owner TEXT, mime TEXT, bytes BLOB);
      CREATE TABLE IF NOT EXISTS accounts(token TEXT PRIMARY KEY, uid TEXT, expiry INTEGER);`)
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
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }
  list(table) {
    return this.query('SELECT data FROM ' + table + ' ORDER BY rowid DESC').map((x) => JSON.parse(x.data))
  }
  get(table, key) {
    check(typeof key === 'string', '缺少记录编号')
    const row = this.one('SELECT data FROM ' + table + ' WHERE id=?', key)
    return find(row ? [JSON.parse(row.data)] : [], key)
  }
  put(table, row) {
    this.run(
      'INSERT INTO ' + table + '(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
      row.id,
      JSON.stringify(row),
    )
    return row
  }
  enqueue(circle, type, input, due, key = id()) {
    this.run(
      'INSERT OR IGNORE INTO jobs(id,data) VALUES (?,?)',
      key,
      JSON.stringify({ id: key, circle, type, input, due, tries: 0, status: 'waiting' }),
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
