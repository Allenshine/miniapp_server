import { Store } from './store.mjs'
import { id, Problem } from './core.mjs'
import { handle } from './routes.mjs'
import { tick, workerRoles } from './jobs.mjs'

const [role, file, mode] = process.argv.slice(2)
const db = new Store(file),
  pending = new Map()
const send = (message) => {
  if (process.connected) process.send(message, () => {})
}
function ask(target, request, trace) {
  return new Promise((resolve, reject) => {
    const key = id()
    pending.set(key, { resolve, reject })
    send({ type: 'ask', target, request, trace, key })
  })
}
async function run({ request, from, key, trace }) {
  const at = Date.now()
  const reply = { type: 'result', key }
  try {
    reply.value = await handle(db, role, request, (target, next = request) => ask(target, next, trace), trace)
  } catch (error) {
    if (!error.status) console.error(role, error)
    reply.issue = { status: error.status ?? 500, message: error.status ? error.message : '服务处理失败' }
  }
  try {
    db.span(
      trace,
      request.uid,
      from,
      role,
      request.op || request.section || request.kind,
      process.pid,
      at,
      Date.now() - at,
      reply.issue?.status ?? 200,
    )
  } catch (e) {
    console.error(role, e.message)
  }
  send(reply)
}
process.on('message', (msg) => {
  if (msg.type === 'invoke') return void run(msg)
  const p = pending.get(msg.key)
  if (!p) return
  pending.delete(msg.key)
  if (msg.issue) p.reject(new Problem(msg.issue.message, msg.issue.status))
  else p.resolve(msg.value)
})
if (mode !== 'manual' && workerRoles.includes(role)) {
  const pulse = () => {
    try {
      tick(db, role, Date.now())
    } catch (e) {
      console.error(role, e.message)
    }
  }
  setInterval(pulse, role === 'scheduler' ? 60000 : 1100).unref()
  pulse()
}
function shutdown() {
  db.close()
  process.exit(0)
}
process.once('disconnect', shutdown)
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
send({ type: 'ready' })
