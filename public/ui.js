import { h, btn, open, cmd, tag, time, stateTag, rows, panels, blank, artwork } from './panels.js'
import { monitor, stream, entities } from './monitor.js'
import { formFor } from './forms.js'

const root = document.querySelector('#root'),
  sheet = document.querySelector('#sheet'),
  notice = document.querySelector('#notice')
const s = {
  home: null,
  c: null,
  page: '圈子管理',
  tab: '内容',
  period: 'week',
  filter: '全部',
  query: '',
  status: '',
  type: '',
  order: 'heat',
}
const tasks = {
  opening: '活动开场提醒',
  registration: '报名待审提醒',
  index: '更新索引',
  appointment: '日程提醒',
  ownerNotice: '管理员提醒',
  weekly: '每周权益提醒',
  rank: '内容排序',
  reminder: '签到提醒',
  daily: '每日权益',
  ingest: '同步外部事件',
  recognize: '勋章发放',
  reply: '评论提醒',
  group: '群聊同步',
  announcement: '发送公告',
}
const verbs = {
  restrict: '访问限制',
  callback: '审批回调',
  campaign: '签到企划',
  placement: '展示位',
  reserve: '预约',
  reconcile: '校验与补录',
  link: '关联',
  redeem: '领取',
  joinSign: '加入并签到',
  switches: '发言设置',
  curate: '推荐排序',
  ticket: '刷新入场码',
  entity: '录入实体',
  rebuild: '重算',
  candidates: '候选内容',
  receive: '外部事件',
  propose: '提交变更',
  decide: '处理申请',
  apply: '应用配置',
  membership: '加入或退出',
  members: '调整权限',
  moderate: '内容管理',
  group: '群聊管理',
  submit: '投稿或评论',
  register: '活动报名',
  event: '活动管理',
  sign: '签到',
  rule: '编辑奖励',
  award: '发放补签卡',
  claim: '领取奖励',
  announce: '发布公告',
  react: '点赞操作',
  read: '已读消息',
  fanTitle: '修改称呼',
  wear: '佩戴勋章',
  vocabulary: '更新词表',
  punish: '调整禁言',
  auditRegistration: '报名审核',
  attendance: '核销签到',
  directory: '经营配置',
  batchModerate: '批量管理',
  supporter: '支持者变更',
  retry: '任务重试',
  ingest: '同步数据',
}
const labels = {
  policy: '推荐与权益策略',
  programs: '子社群',
  name: '名称',
  type: '类型',
  entity: '关联编号',
  status: '状态',
  bio: '简介',
  owner: '圈主',
  color: '主题色',
  window: '补签天数',
  tabs: '栏目',
  background: '背景图',
  fanName: '粉丝称呼',
  audience: '可见成员',
  reviewPosts: '投稿审核',
}
const who = (uid) => s.home.accounts.find((a) => a.id === uid)?.name ?? uid
const icons = {
  圈子管理: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h6v6h-6z',
  审核中心: 'M6 5H4v16h16V5h-2 M8 3h8v4H8z M8 14l3 3 5-6',
  任务队列: 'M4 7h16 M4 12h16 M4 17h16 M8 5v4 M16 10v4 M10 15v4',
  服务链路: 'M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M15 3h6v6h-6z M9 6h6',
  实体目录: 'M12 2l10 5-10 5L2 7z M2 12l10 5 10-5 M2 17l10 5 10-5',
  操作记录: 'M4 11a8 8 0 1 1 1 5 M4 5v6h5 M12 7v6l3 2',
  我的圈子: 'M12 20S3 15 3 9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6-9 11-9 11Z',
  刷新: 'M4 11a8 8 0 0 1 14-5l2 3m0-6v6h-6 M20 13a8 8 0 0 1-14 5l-2-3m0 6v-6h6',
  搜索: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
}
const icon = (x) =>
  `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[x]}"/></svg>`
const logo = `<div class="logo"><svg width="37" height="37" viewBox="0 0 40 40"><circle fill="#3157e7" cx="20" cy="20" r="19"/><circle fill="white" cx="20" cy="20" r="6"/><ellipse cx="20" cy="20" rx="17" ry="7" transform="rotate(-38 20 20)" fill="none" stroke="white" stroke-width="2"/><circle fill="#ffd278" cx="31" cy="9" r="4"/></svg>星屿<span>ORBIT</span></div>`
let timer,
  busy = false
function flash(msg) {
  notice.textContent = msg
  notice.classList.add('show')
  clearTimeout(timer)
  timer = setTimeout(() => notice.classList.remove('show'), 3000)
}
async function api(path, data) {
  const options =
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
          body: JSON.stringify(data),
        }
  const res = await fetch('/api/' + path, options),
    value = await res.json()
  if (!res.ok) throw Object.assign(Error(value.error), { code: res.status })
  return value
}
function pageTitle(name, buttons = '', count = '') {
  return `<div class="bar heading"><h1>${h(name)} ${count !== '' ? `<span>${count}</span>` : ''}</h1><div class="tools">${buttons}</div></div>`
}
function catalog() {
  const ops = s.home.viewer.role !== 'fan'
  let data = s.home.circles.filter((c) => s.page !== '我的圈子' || c.joined)
  const opts = (items, value) =>
    Object.entries(items)
      .map(([k, v]) => `<option value="${h(k)}" ${k === value ? 'selected' : ''}>${h(v)}</option>`)
      .join('')
  return (
    pageTitle(
      s.page,
      ops ? open('批量建圈', 'bulk') + open('＋ 新建圈子', 'circle', {}, 'primary') : '',
      data.length,
    ) +
    `<section class="block catalog">
    <div class="bar filters"><div class="tools">
    <label class="search">${icon('搜索')}<input type="search" placeholder="搜索圈名或编号" aria-label="搜索圈子" id="query" value="${h(s.query)}"></label>
    <select aria-label="类型" id="type">${opts({ '': '全部类型', ...Object.fromEntries(s.home.types.map((x) => [x, x])) }, s.type)}</select>
    <select aria-label="状态" id="status">${opts({ '': '全部状态', live: '开放', limited: '指定可见', offline: '已下线' }, s.status)}</select></div>
    <div class="tools">${ops ? btn('批量改配置', 'batchConfig', {}, 'subtle') + btn('批量改状态', 'batchStatus', {}, 'subtle') : ''}
    <select aria-label="排序" id="order">${opts({ heat: '热度优先', time: '最近更新', member: '成员最多' }, s.order)}</select></div></div>
    <div id="catalogRows">${listRows()}</div></section>`
  )
}
function listRows() {
  const ops = s.home.viewer.role !== 'fan',
    needle = s.query.toLowerCase().trim()
  const data = s.home.circles.filter(
    (c) =>
      (s.page !== '我的圈子' || c.joined) &&
      (!s.type || s.type === c.type) &&
      (!s.status || s.status === c.status) &&
      [c.name, c.id, c.entity].some((x) => x?.toLowerCase().includes(needle)),
  )
  if (s.order === 'time') data.sort((a, b) => b.updated - a.updated)
  if (s.order === 'member') data.sort((a, b) => b.memberCount - a.memberCount)
  return (
    rows(
      ['圈子', '类型', '可见状态', '成员', '热度', ops ? '待审内容' : '今日签到', '最近更新', '操作'],
      data.map((c) => {
        const arg = { id: c.id }
        return [
          `<div class="rowName">${ops ? `<input name="circleRow" value="${c.id}" type="checkbox" aria-label="选择${h(c.name)}">` : ''}
      ${artwork(c)}<div>${btn(c.name, 'circle', arg, 'name')}<small class="line">${h(c.entity ?? c.fanName)}</small></div></div>`,
          h(c.type),
          stateTag(c.status),
          c.memberCount,
          `<b class="digits">${c.heat}</b>`,
          ops
            ? c.pending
              ? btn(c.pending + ' 条', 'pending', arg, 'link accent')
              : '—'
            : c.signed
              ? '已签到'
              : c.today + ' 人',
          `<small>${time(c.updated)}</small>`,
          btn('进入', 'circle', arg, 'link') + (ops ? btn('编辑', 'edit', arg, 'link') : ''),
        ]
      }),
      '没有匹配的圈子',
    ) + `<div class="foot">共 ${data.length} 个圈子</div>`
  )
}
function reviews() {
  return (
    pageTitle('审核中心', '', s.home.reviews.filter((r) => r.state === 'pending').length) +
    (s.home.reviews
      .map((r) => {
        const pending = r.state === 'pending',
          mine = r.author === s.home.viewer.id
        const diff = r.changes
          .map(({ settings, before }) => {
            const pretty = (k, v) =>
              k === 'policy' && v
                ? '个性化 ' +
                  v.exposure +
                  '% · 优先 ' +
                  v.prefix +
                  ' 条 · 每 ' +
                  v.interval +
                  ' 条插卡 · 月上限 ' +
                  (v.monthlyCap || '不限') +
                  ' · 管理员' +
                  (v.hideAdmins ? '隐藏' : '公开') +
                  ' · 生效区间 ' +
                  v.start +
                  ' 至 ' +
                  v.end
                : k === 'programs' && v
                  ? v
                      .map((x) =>
                        [x.key, x.name, x.status, x.entities.join('、'), x.tasks.join('、')].join(' · '),
                      )
                      .join(' / ') || '无'
                  : k === 'owner'
                    ? who(v)
                    : typeof v === 'boolean'
                      ? v
                        ? '开启'
                        : '关闭'
                      : Array.isArray(v)
                        ? v.join('、')
                        : k === 'status'
                          ? { live: '开放', limited: '指定可见', offline: '下线' }[v]
                          : v
            const items = Object.keys(settings).filter(
              (k) => !before || JSON.stringify(before[k]) !== JSON.stringify(settings[k]),
            )
            return (
              `<h4>${h(settings.name)}</h4>` +
              rows(
                ['变更项', '当前值', '申请值'],
                items.map((k) => [
                  h(labels[k]),
                  h(before ? pretty(k, before[k]) : '—'),
                  h(pretty(k, settings[k])),
                ]),
                '配置未变化',
              )
            )
          })
          .join('')
        const controls = mine
          ? cmd('撤回申请', 'decide', { id: r.id, verdict: 'withdrawn' })
          : s.home.viewer.role === 'lead'
            ? open('驳回', 'decision', { id: r.id }) +
              cmd('审核通过', 'decide', { id: r.id, verdict: 'accepted' }, 'primary')
            : ''
        return `<section class="block review"><div class="bar"><h3>${h(r.changes[0].settings.name)}${r.changes.length > 1 ? ' 等 ' + r.changes.length + ' 项' : ''}　${stateTag(r.state)}</h3><div class="tools">${pending ? controls : ''}</div></div>
        <p>${h(r.reason || '圈子配置变更')}</p><small>${who(r.author)} 提交于 ${time(r.created)}　${r.reviewer ? who(r.reviewer) + ' · ' + time(r.decided) + ' ' + h(r.note) : '需由另一位主管审核'}</small>
        <details ${pending ? 'open' : ''}><summary>查看变更</summary>${diff}</details></section>`
      })
      .join('') || blank('暂无变更申请'))
  )
}
function operations() {
  const name = (id) => h(s.home.circles.find((c) => c.id === id)?.name ?? '工作台')
  const jobs = s.page === '任务队列'
  return (
    pageTitle(
      s.page,
      jobs && s.home.viewer.role === 'lead' ? btn('处理到期任务', 'drain', {}, 'primary') : '',
    ) +
    '<section class="block">' +
    (jobs
      ? rows(
          ['任务', '圈子', '执行时间', '尝试次数', '状态', '结果'],
          s.home.jobs.map((j) => [
            h(tasks[j.type] ?? j.type),
            name(j.circle),
            time(j.finished ?? j.due),
            j.tries,
            stateTag(j.status),
            h(j.error ?? '—') +
              (j.status === 'failed' && s.home.viewer.role === 'lead'
                ? cmd('重试', 'retry', { id: j.id }, 'link')
                : ''),
          ]),
        )
      : rows(
          ['时间', '操作人', '操作', '范围', '记录编号'],
          s.home.audit.map((a) => [
            time(a.at),
            who(a.actor),
            h(verbs[a.action] ?? a.action),
            name(a.circle),
            h(a.target || '—'),
          ]),
        )) +
    '</section>'
  )
}
function detail() {
  const c = s.c,
    ops = s.home.viewer.role !== 'fan'
  const tabs = ['内容', '推荐', '企划', '成员', '签到', '奖励', '活动', '群聊', '榜单', '经营', '消息'].filter(
    (tab) => {
      if (c.managing || ['成员', '签到', '奖励', '消息'].includes(tab)) return true
      if (tab === '企划') return true
      const related = {
        推荐: ['动态', '讨论', '资讯'],
        内容: ['动态', '讨论', '资讯'],
        经营: ['日程', '商品'],
      }[tab] ?? [tab]
      return related.some((x) => c.tabs.includes(x))
    },
  )
  if (!tabs.includes(s.tab)) s.tab = tabs[0]
  return (
    `<section class="block overview"><div class="bar"><div class="rowName">${artwork(c, 70)}
    <div><h1>${h(c.name)} ${stateTag(c.status)}</h1><p>${h(c.bio)}</p>
    <small>${c.memberCount} 位${h(c.fanName)}　·　${c.heat} 热度　·　${c.today} 人今日签到</small></div></div>
    <div class="tools"><a class="button" href="/api/circles/${c.id}/poster" download="orbit.svg">分享图</a>
    ${
      ops
        ? btn('编辑配置', 'edit', { id: c.id }, 'primary')
        : !c.joined
          ? cmd('加入圈子', 'membership', { mode: 'join' }) + cmd('加入并签到', 'joinSign', {}, 'primary')
          : (s.home.viewer.id !== c.owner ? cmd('退出圈子', 'membership', { mode: 'leave' }) : '') +
            (c.signed ? tag('已签到', 'green') : cmd('签到', 'sign', {}, 'primary'))
    }</div></div>
    <div class="tabs">${tabs.map((x) => btn(x + (x === '消息' && c.unread ? ' ' + c.unread : ''), 'tab', { x }, s.tab === x ? 'active' : '')).join('')}</div></section>` +
    (s.tab === '推荐' && s.feed ? stream(s) : panels(s))
  )
}
function render() {
  const { home, c } = s,
    u = home.viewer,
    ops = u.role !== 'fan'
  const nav = ops
    ? ['圈子管理', '审核中心', '实体目录', '任务队列', '操作记录', '服务链路']
    : ['圈子管理', '我的圈子']
  const waiting = home.reviews?.filter((r) => r.state === 'pending').length
  root.innerHTML = `<aside>${logo}<div class="navhead">${ops ? '运营工作台' : '社区空间'}</div><nav>${nav.map((x) => `<button class="${s.page === x ? 'selected' : ''}" data-go="page" data-arg='${JSON.stringify({ x })}'>${icon(x)}${x}${x === '审核中心' && waiting ? `<span>${waiting}</span>` : ''}</button>`).join('')}</nav>
    <div class="sidefoot"><i></i> 本地演示环境</div></aside>
    <main><header><div class="crumb">${c ? btn('‹ 圈子列表', 'page', { x: s.page }, 'link') + '<span>/</span>' + h(c.name) : '工作台 <span>/</span> ' + s.page}</div>
    <div class="tools"><button class="subtle" title="刷新" aria-label="刷新" data-go="refresh">${icon('刷新')}</button>
    <span class="avatar">${h(u.name[0])}</span><select id="account" aria-label="切换演示身份">${home.accounts.map((a) => `<option value="${a.id}" ${a.id === u.id ? 'selected' : ''}>${h(a.name)} · ${h(a.title)}</option>`).join('')}</select>
    ${btn('退出', 'logout', {}, 'subtle')}</div></header>
    <div class="content">${c ? detail() : s.page === '服务链路' ? monitor(s) : s.page === '实体目录' ? entities(s) : s.page === '审核中心' ? reviews() : s.page === '任务队列' || s.page === '操作记录' ? operations() : catalog()}</div></main>`
}
async function loadFeed(more = false) {
  const next = more ? s.feed?.next : null
  const page = await api(
    'circles/' + s.c.id + '/feed?limit=10&mode=' + (s.mode ?? 'mixed') + (next ? '&cursor=' + next : ''),
  )
  s.feed = next ? { ...page, items: [...s.feed.items, ...page.items] } : page
}
async function refresh(key = s.c?.id) {
  s.home = await api('home')
  if (!s.home.types.includes(s.type)) s.type = ''
  s.c =
    key && s.home.circles.some((c) => c.id === key) ? await api('circles/' + key + '?period=' + s.period) : null
  if (s.home.viewer.role === 'fan' && !['圈子管理', '我的圈子'].includes(s.page)) s.page = '圈子管理'
  if (s.c && s.tab === '推荐') await loadFeed()
  if (!s.c && s.page === '服务链路') {
    s.trace = null
    s.system = await api('system')
  }
  if (!s.c && s.page === '实体目录') s.directory = await api('entities')
  render()
}
async function command(op, data) {
  if (op === 'propose') await api('actions/propose', { ...data, preview: true })
  await api('actions/' + op, { ...(s.c ? { circle: s.c.id } : {}), ...data })
  if (op === 'propose') {
    s.page = '审核中心'
    s.c = null
  }
  await refresh()
  flash(op === 'propose' ? '已提交审核' : '操作成功')
}
function dialog(arg) {
  const f = formFor(s, arg)
  sheet.innerHTML = `<form><div class="bar"><h2>${h(f.title)}</h2>${btn('×', 'close', {}, 'close')}</div>
    <div class="fields">${f.html}</div><div class="error" role="alert"></div>
    <footer>${btn('取消', 'close')}<button type="submit" class="primary">${h(f.save)}</button></footer></form>`
  sheet.showModal()
  sheet.querySelector('form').onsubmit = async (e) => {
    e.preventDefault()
    const submit = e.target.querySelector('[type=submit]')
    submit.disabled = true
    try {
      const args = Object.fromEntries(new FormData(e.target))
      for (const key of ['file', 'clip'])
        if (args[key]) {
          if (args[key].size) {
            const grant = await api('uploads', { purpose: key === 'file' ? 'image' : 'clip' })
            const res = await fetch(grant.path, {
              headers: { 'X-Upload-Key': grant.key },
              method: 'POST',
              body: args[key],
            })
            const data = await res.json()
            if (!res.ok) throw Error(data.error)
            args[key] = data.id
          } else args[key] = ''
        }
      await command(f.op, f.build(args))
      sheet.close()
    } catch (err) {
      sheet.querySelector('.error').textContent = err.message
    } finally {
      submit.disabled = false
    }
  }
}
async function loginScreen() {
  const accounts = await api('accounts')
  root.innerHTML = `<section class="block login">${logo}<h2>选择本地演示身份</h2>${accounts.map((a) => btn(a.name + ' · ' + a.title, 'login', { user: a.id })).join('')}</section>`
}
const checked = (name) =>
  [...document.querySelectorAll('input[name="' + name + '"]:checked')].map((node) => node.value)
async function click(go, a) {
  switch (go) {
    case 'trace': {
      const payload = await api('system' + (a.key ? '?trace=' + a.key : ''))
      s.trace = a.key
      s.system = a.key
        ? {
            ...payload,
            spans: [...payload.spans, ...s.system.spans.filter((v) => v.trace !== a.key)].slice(0, 150),
          }
        : payload
      return render()
    }
    case 'mode':
      s.mode = a.mode
      await loadFeed()
      return render()
    case 'more':
      await loadFeed(true)
      return render()
    case 'login':
      await api('login', a)
      sessionStorage.removeItem('signedOut')
      s.page = '圈子管理'
      return refresh(null)
    case 'logout':
      await api('logout', {})
      sessionStorage.setItem('signedOut', '1')
      return loginScreen()
    case 'page':
      s.page = a.x
      s.query = ''
      s.status = ''
      s.type = ''
      return refresh(null)
    case 'circle':
    case 'pending':
      s.tab = '内容'
      s.filter = go === 'pending' ? '待审核' : '全部'
      return refresh(a.id)
    case 'tab':
      s.tab = a.x
      return refresh()
    case 'period':
      s.period = a.k
      return refresh()
    case 'filter':
      s.filter = a.x
      return render()
    case 'refresh':
      return refresh()
    case 'drain':
      await api('drain', {})
      return refresh()
    case 'edit':
      return dialog({ kind: 'circle', original: await api('circles/' + a.id) })
    case 'form':
      return dialog(a)
    case 'close':
      sheet.close()
      return
    case 'command':
      if (
        (a.data.remove ||
          a.data.cancel ||
          ['remove', 'transfer', 'leave', 'unbind', 'accepted'].includes(a.data.mode ?? a.data.verdict)) &&
        !confirm('确认执行这项操作？')
      )
        return
      return command(a.op, a.data)
    case 'batchConfig':
    case 'batchStatus': {
      const ids = checked('circleRow')
      if (!ids.length) return flash('请先选择圈子')
      return dialog({
        kind: go,
        items: ids.map((id) => ({ circle: id, version: s.home.circles.find((c) => c.id === id).version })),
      })
    }
    case 'batch': {
      const ids = checked('entry')
      if (!ids.length) return flash('请先选择内容')
      return command('batchModerate', { ids, mode: a.mode })
    }
  }
}
document.addEventListener('click', async (event) => {
  const b = event.target.closest('[data-go]')
  if (!b || busy) return
  busy = true
  root.inert = true
  try {
    await click(b.dataset.go, JSON.parse(b.dataset.arg || '{}'))
  } catch (e) {
    if (e.code === 401) await loginScreen()
    else flash(e.message)
  } finally {
    root.inert = false
    busy = false
  }
})
document.addEventListener('input', (e) => {
  const { id, value } = e.target
  if (['query', 'type', 'status', 'order'].includes(id)) {
    s[id] = value
    document.querySelector('#catalogRows').innerHTML = listRows()
  }
})
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'account' || busy) return
  root.inert = busy = true
  try {
    await api('login', { user: e.target.value })
    await refresh()
  } catch (err) {
    flash(err.message)
  } finally {
    root.inert = busy = false
  }
})
try {
  if ((await api('session')).user) await refresh()
  else if (sessionStorage.getItem('signedOut')) await loginScreen()
  else await click('login', { user: 'ops' })
} catch (e) {
  flash(e.message)
}
