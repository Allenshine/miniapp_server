import { mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { Store } from './store.mjs'
import { seed } from './demo.mjs'
import { drain } from './jobs.mjs'
import { serverFor } from './http.mjs'

const path = process.env.ORBIT_DB || resolve('var', 'orbit.sqlite')
if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
const db = new Store(path)
if (process.env.ORBIT_SEED !== '0') seed(db)
const app = serverFor(db)
let lastRun = 0
const timer = setInterval(() => {
  try {
    const now = Date.now()
    drain(db, now, now - lastRun >= 60000)
    if (now - lastRun >= 60000) lastRun = now
  } catch (e) {
    console.error('定时任务异常', e.message)
  }
}, 1250)
timer.unref()
app.listen(Number(process.env.PORT ?? 4180), '127.0.0.1', () => {
  console.log('Orbit 仅供本地演示 http://127.0.0.1:' + app.address().port)
})
function shutdown() {
  clearInterval(timer)
  app.close(() => db.close())
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
