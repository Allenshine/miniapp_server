import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from './store.mjs'
import { seed } from './demo.mjs'
import { serverFor } from './http.mjs'
import { startPeers } from './runtime.mjs'

const temp = process.env.ORBIT_DB === ':memory:' ? mkdtempSync(join(tmpdir(), 'orbit-')) : null
const path = temp ? join(temp, 'demo.sqlite') : resolve(process.env.ORBIT_DB || 'var/orbit.sqlite')
mkdirSync(dirname(path), { recursive: true })
const db = new Store(path)
db.migrate()
if (process.env.ORBIT_SEED !== '0') seed(db)
const mesh = await startPeers(path)
const app = serverFor(db, mesh)
app.on('error', (e) => {
  console.error(e.message)
  process.exitCode = 1
  shutdown()
})
app.listen(Number(process.env.PORT ?? 4180), '127.0.0.1', () => {
  console.log(
    'Orbit 仅供本地演示 http://127.0.0.1:' + app.address().port + ' · ' + mesh.info().length + ' 个进程',
  )
})
let closing = false
function shutdown() {
  if (closing) return
  closing = true
  app.close(async () => {
    await mesh.close()
    db.close()
    if (temp) rmSync(temp, { recursive: true, force: true })
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
