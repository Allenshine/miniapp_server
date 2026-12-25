import { fork } from 'node:child_process'
import { id, Problem, check } from './core.mjs'
import { roles } from './routes.mjs'

// Only the edge listens on TCP. Workers can address a named peer through their parent.
export async function startPeers(file, options = {}) {
  check(file !== ':memory:', '多进程需要共享文件')
  const peers = new Map(),
    pending = new Map()
  let stopping = false
  function call(target, request, trace, from = 'edge') {
    return new Promise((resolve, reject) => {
      const child = peers.get(target)
      if (!child?.ready || !child.connected) return reject(new Problem('服务暂不可用 ' + target, 503))
      const key = id()
      const finish = (issue, value) => {
        if (!pending.delete(key)) return
        clearTimeout(timer)
        if (issue) reject(new Problem(issue.message, issue.status))
        else resolve(value)
      }
      const timer = setTimeout(() => finish({ message: '服务超时 ' + target, status: 504 }), 12000)
      pending.set(key, { child, finish })
      child.send({ type: 'invoke', key, request, trace, from }, (err) => {
        if (err) finish({ message: '服务已断开', status: 503 })
      })
    })
  }
  function launch(role) {
    return new Promise((resolve, reject) => {
      const child = fork(
        new URL('./peer.mjs', import.meta.url),
        [role, file, options.manual ? 'manual' : 'auto'],
        { execArgv: [] },
      )
      peers.set(role, child)
      const timer = setTimeout(() => child.kill(), 15000)
      const send = (msg) => {
        if (child.connected) child.send(msg, () => {})
      }
      child.on('error', (err) => {
        if (!child.ready) reject(err)
      })
      child.on('message', (msg) => {
        const { key, type } = msg
        if (type === 'ready') {
          clearTimeout(timer)
          child.ready = true
          resolve()
        } else if (type === 'result') {
          const waiter = pending.get(key)
          if (waiter?.child === child) waiter.finish(msg.issue, msg.value)
        } else if (type === 'ask') {
          call(msg.target, msg.request, msg.trace, role).then(
            (value) => send({ type: 'answer', key, value }),
            (e) => send({ type: 'answer', key, issue: { message: e.message, status: e.status ?? 503 } }),
          )
        }
      })
      child.on('exit', () => {
        clearTimeout(timer)
        peers.delete(role)
        for (const p of pending.values())
          if (p.child === child) p.finish({ message: '服务已退出', status: 503 })
        if (!child.ready) reject(new Error('服务启动失败 ' + role))
        else if (!stopping)
          setTimeout(() => {
            if (!stopping) launch(role).catch((e) => console.error(e.message))
          }, 250).unref()
      })
    })
  }
  async function close() {
    stopping = true
    await Promise.all(
      [...peers.values()].map(
        (child) =>
          new Promise((resolve) => {
            child.once('exit', resolve)
            child.kill('SIGTERM')
          }),
      ),
    )
  }
  const info = () => [
    { role: 'edge', pid: process.pid, ready: true },
    ...roles.map((role) => {
      const child = peers.get(role)
      return { role, pid: child?.pid ?? null, ready: !!child?.ready }
    }),
  ]
  try {
    await Promise.all(roles.map(launch))
    return { call, info, close }
  } catch (err) {
    await close()
    throw err
  }
}
