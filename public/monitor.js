import { h, btn, tag, rows, time, open, cmd } from './panels.js'
const labels = {
  edge: '本地入口',
  operations: '运营后台',
  gateway: '成员网关',
  conversation: '互动网关',
  club: '圈子服务',
  catalog: '资料与配置',
  approval: '审批',
  discussion: '内容互动',
  activities: '报名与核销',
  groups: '群关系',
  scheduler: '定时调度',
  sorter: '榜单排序',
  indexer: '搜索索引',
  delivery: '消息投递',
  rewards: '成长任务',
  bridge: '事件同步',
  queue: '持久队列',
}
const name = (k) => h(labels[k] ?? k)
export function monitor(s) {
  const { services, spans, ticks, signals } = s.system
  const healthy = services.filter((v) => v.ready).length
  const current = s.trace ?? spans[0]?.trace
  const related = spans.filter((v) => v.trace === current).sort((a, b) => a.at - b.at || b.seq - a.seq)
  const latest = [...new Map(spans.map((v) => [v.trace, v])).values()].slice(0, 16)
  const nodes = services
    .map((v) => {
      const tick = ticks.find((t) => t.role === v.role)
      return `<div class="node"><div><i class="lamp ${v.ready ? 'on' : ''}"></i><b>${name(v.role)}</b></div><small>PID ${v.pid ?? '—'} ${tick ? '· ' + time(tick.at) : ''}</small></div>`
    })
    .join('')
  const line = related
    .map(
      (v) =>
        `<div class="hop"><span>${name(v.caller)}</span><b>→</b><strong>${name(v.service)}</strong><code>${h(v.method)}</code><small>${v.elapsed} ms</small>${tag(v.status, v.status === 200 ? 'green' : 'red')}</div>`,
    )
    .join('')
  return `<div class="bar heading"><h1>服务链路 <span>${healthy} / ${services.length} 在线</span></h1>${btn('刷新记录', 'trace', {})}</div>
    <section class="block"><div class="nodes">${nodes}</div></section>
    <section class="block"><div class="bar"><h3>一次请求经过的服务</h3><code>${h(current)}</code></div>${line || '等待调用记录'}</section>
    <section class="block"><h3>最近请求</h3>${rows(
      ['时间', '发起人', '操作', '请求编号', ''],
      latest.map((v) => [
        time(v.at),
        h(s.home.accounts.find((a) => a.id === v.actor)?.name ?? '系统'),
        h(v.method),
        h(v.trace),
        btn('查看链路', 'trace', { key: v.trace }, 'link'),
      ]),
    )}</section>
    <section class="block"><h3>业务事件</h3>${rows(
      ['时间', '类型', '范围', ''],
      signals.map((v) => [
        time(v.at),
        h(v.topic),
        h(v.circle),
        v.trace ? btn('查看链路', 'trace', { key: v.trace }, 'link') : '—',
      ]),
    )}</section>`
}
export function entities(s) {
  const items = s.directory.map((v) => [
    h(v.name),
    h(v.id),
    h(v.type),
    v.circles
      .map((key) => btn(s.home.circles.find((c) => c.id === key)?.name ?? key, 'circle', { id: key }, 'link'))
      .join('') || '未关联',
  ])
  return `<div class="bar heading"><h1>实体目录 <span>${items.length}</span></h1>${open('＋ 录入实体', 'entity', {}, 'primary')}</div>
    <section class="block">${rows(['名称', '编号', '类型', '已关联的圈子'], items)}</section>`
}
export function stream(s) {
  const { feed } = s
  const modes = { mixed: '综合', latest: '最新', discussion: '评论', video: '视频', host: '圈主', mine: '我的' }
  const toggle = Object.entries(modes)
    .map(([mode, title]) => btn(title, 'mode', { mode }, feed.mode === mode ? 'primary' : ''))
    .join('')
  const areas = { group: '群聊', campaign: '企划', placement: '企划', activity: '活动', entry: '内容' }
  const contents = feed.items.map(({ type, data: v }) => {
    const title = type === 'entry' ? s.home.accounts.find((a) => a.id === v.user)?.name : (v.name ?? v.title)
    const body =
      v.body ?? v.description ?? v.details ?? (v.followers !== undefined ? v.followers + ' 人关注' : '')
    const action =
      type === 'entry' && s.c.joined
        ? cmd(v.liked ? '取消赞' : '赞 ' + v.likes, 'react', { id: v.id, active: !v.liked })
        : ''
    return `<article><div class="bar"><strong>${h(title)} ${v.pinned ? tag('置顶') : ''}</strong>${tag(areas[type])}</div><p>${h(body)}</p>
    <div class="tools">${action}${btn('查看' + areas[type], 'tab', { x: areas[type] }, 'link')}</div></article>`
  })
  return `<section class="block"><div class="bar"><div class="tools">${toggle}</div><small>排序版本 ${feed.version}</small></div>
  ${contents.join('') || '<p class="empty">暂时没有内容</p>'}${feed.next ? btn('加载更多', 'more') : ''}</section>`
}
