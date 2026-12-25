export const h = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  )
export const time = (ts) =>
  ts
    ? new Intl.DateTimeFormat('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Shanghai',
        hour12: false,
      }).format(ts)
    : '—'
export const btn = (label, go, arg = {}, cls = '') =>
  `<button type="button" class="${cls}" data-go="${go}" data-arg="${h(JSON.stringify(arg))}">${h(label)}</button>`
export const open = (label, kind, arg = {}, cls = '') => btn(label, 'form', { kind, ...arg }, cls)
export const cmd = (label, op, data = {}, cls = '') => btn(label, 'command', { op, data }, cls)
export const blank = (label) => `<div class="empty">${h(label)}</div>`
export const tag = (label, mode = '') => `<span class="badge ${mode}">${h(label)}</span>`
export const names = {
  live: '开放',
  limited: '指定可见',
  offline: '已下线',
  pending: '待审核',
  accepted: '已通过',
  rejected: '未通过',
  published: '已发布',
  cancelled: '已取消',
  withdrawn: '已撤回',
  done: '已完成',
  waiting: '排队中',
  failed: '失败',
  post: '动态',
  video: '视频投稿',
  comment: '评论',
  song: '音乐分享',
  news: '资讯',
  appearance: '空降',
  sign: '签到',
  streak: '连续签到',
  event: '活动签到',
  support: '支持者',
  points: '个人积分',
  heat: '圈子热度',
}
export const stateTag = (value) =>
  tag(
    names[value] ?? value,
    ['live', 'accepted', 'published', 'done'].includes(value)
      ? 'green'
      : ['pending', 'waiting', 'limited'].includes(value)
        ? 'orange'
        : ['failed', 'rejected'].includes(value)
          ? 'red'
          : '',
  )
export function artwork(c, size = 42) {
  if (c.background)
    return `<img class="cover" width="${size}" height="${size}" alt="" src="/api/images/${h(c.background)}">`
  const hash = [...c.name].reduce((n, x) => n + x.codePointAt(0), 0)
  const style = hash % 4
  const shape = [
    '<circle cx="50" cy="50" r="36" fill="#101836"/><g stroke="#ffffff65" fill="none"><circle cx="50" cy="50" r="30"/><circle cx="50" cy="50" r="24"/></g><circle cx="50" cy="50" r="13" fill="#ffdb90"/><path d="M75 13L67 52 55 62" stroke="white" stroke-width="5" fill="none"/>',
    '<circle cx="64" cy="34" r="19" fill="#ffdc95"/><path d="M0 58 Q24 22 58 58T114 45V100H0" fill="#e5f5ff" opacity=".85"/><path d="M0 80Q29 91 62 60T110 82V100H0" fill="#11193e" opacity=".75"/>',
    '<g fill="#fff7cf">' +
      Array.from(
        { length: 8 },
        (_, i) => `<ellipse cx="50" cy="28" rx="9" ry="20" transform="rotate(${45 * i} 50 50)"/>`,
      ).join('') +
      '</g><circle cx="50" cy="50" r="13" fill="#ff9760"/>',
    '<g fill="none" stroke-width="7" stroke="#fff2d7">' +
      [0, 1, 2, 3]
        .map(
          (i) => `<path d="M -10 ${35 + i * 12} Q 21 ${6 + i * 12} 48 ${32 + i * 12} T 110 ${24 + i * 12}"/>`,
        )
        .join('') +
      '</g>',
  ][style]
  return `<svg aria-hidden="true" class="cover" width="${size}" height="${size}" viewBox="0 0 100 100"><path fill="${h(c.color)}" d="M0 0H100V100H0Z"/>${shape}</svg>`
}
export function rows(head, data, empty = '暂无记录') {
  if (!data.length) return blank(empty)
  return `<div class="scroll"><table><thead><tr>${head.map((s) => `<th>${h(s)}</th>`).join('')}</tr></thead><tbody>${data.map((row) => `<tr>${row.map((x) => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}
const block = (title, actions, body) =>
  `<section class="block"><div class="bar"><h3>${h(title)}</h3><div class="tools">${actions}</div></div>${body}</section>`
const stack = (html, empty = '暂无内容') => (html.length ? html.join('') : blank(empty))
export function panels(s) {
  const { home, c, tab, period } = s,
    u = home.viewer,
    ops = u.role !== 'fan',
    admin = c.managing
  const who = (id) => h(home.accounts.find((a) => a.id === id)?.name ?? id)
  const me = c.members.find((m) => m.user === u.id)
  const publish = ops || me
  switch (tab) {
    case '内容': {
      const all = c.entries.filter(
        (e) =>
          !e.parent &&
          (admin ||
            e.user === u.id ||
            (e.kind === 'news' ? c.tabs.includes('资讯') : c.tabs.includes('动态') || c.tabs.includes('讨论'))),
      )
      function entry(e) {
        const data = { id: e.id },
          player = e.kind === 'song' ? 'audio' : 'video'
        const online = e.state === 'published'
        const mod = (title, mode) => cmd(title, 'moderate', { ...data, mode }, 'link')
        const tools = []
        if (admin && e.state === 'pending')
          tools.push(mod('通过', 'publish'), open('驳回', 'reject', data, 'link danger'))
        if (me && online && !e.hidden)
          tools.push(cmd((e.liked ? '已赞 ' : '赞 ') + e.likes, 'react', { ...data, active: !e.liked }, 'link'))
        if (!e.parent && publish && online && !e.hidden) tools.push(open('评论', 'comment', data, 'link'))
        if (admin && online) {
          if (!e.hidden) tools.push(e.pinned ? mod('取消置顶', 'unpin') : mod('置顶', 'pin'))
          if (ops) tools.push(e.featured ? mod('取消精选', 'unfeature') : mod('精选', 'feature'))
          tools.push(e.hidden ? mod('恢复', 'show') : mod('隐藏', 'hide'))
        }
        if (e.user === u.id) tools.push(mod('删除', 'remove'))
        const replies = e.parent
          ? ''
          : c.entries
              .filter((r) => r.parent === e.id)
              .map(entry)
              .join('')
        return `<article class="story ${e.parent ? 'reply' : ''}"><div class="tools">
          ${admin && !e.parent ? `<input type="checkbox" name="entry" value="${e.id}" aria-label="选择这条内容">` : ''}
          <b>${who(e.user)}</b>${e.profile.worn ? tag(e.profile.worn, 'orange') : ''}
          <small>${time(e.created)} · ${h(names[e.kind])}</small>
          ${!online ? stateTag(e.state) : ''}${e.hidden ? tag('隐藏', 'red') : ''}${e.pinned ? tag('置顶') : ''}${e.featured ? tag('精选', 'green') : ''}</div>
          ${e.title ? `<h3>${h(e.title)}</h3>` : ''}<p>${h(e.body)}</p>
          ${e.media ? `<img class="attached" alt="投稿图片" src="/api/images/${h(e.media)}">` : ''}
          ${e.attachment ? `<${player} controls preload="metadata" class="attached" src="/api/clips/${h(e.attachment)}"></${player}>` : ''}
          ${e.reason ? `<small>${h(e.reason)}</small>` : ''}<div class="tools">${tools.join('')}</div>${replies}</article>`
      }
      return block(
        '圈内内容',
        (admin
          ? btn('批量通过', 'batch', { mode: 'publish' }) + btn('批量隐藏', 'batch', { mode: 'hide' })
          : '') + (publish ? open('＋ 发布内容', 'post', {}, 'primary') : ''),
        `<div class="tools filters">${[
          '全部',
          '待审核',
          '动态',
          '评论',
          '视频投稿',
          '资讯',
          '空降',
          '音乐分享',
          '我的',
        ]
          .filter((k) => admin || k !== '资讯' || c.tabs.includes('资讯'))
          .map((x) => btn(x, 'filter', { x }, s.filter === x ? 'chosen' : 'subtle'))
          .join('')}</div>` +
          stack(
            (s.filter === '评论'
              ? c.entries.filter((e) => e.parent)
              : all.filter(
                  (e) =>
                    s.filter === '全部' ||
                    (s.filter === '我的' && e.user === u.id) ||
                    names[e.kind] === s.filter ||
                    names[e.state] === s.filter,
                )
            ).map(entry),
            '当前筛选下没有内容',
          ),
      )
    }
    case '成员': {
      return (
        block(
          '成员与权限',
          admin ? open('设置粉丝称呼', 'title') + open('屏蔽词', 'words') : '',
          rows(
            ['成员', '角色', '签到天数', '积分', '状态', '操作'],
            c.members.map((m) => {
              const a = { user: m.user },
                blocked = c.blocks?.some((b) => b.user === m.user),
                b = c.bans.find((x) => x.user === m.user),
                owner = c.owner === u.id || ops
              let buttons = ''
              if (m.user !== c.owner && owner) {
                buttons += cmd(
                  m.role === '管理员' ? '撤销管理' : '设为管理',
                  'members',
                  { ...a, mode: m.role === '管理员' ? 'revoke' : 'grant' },
                  'link',
                )
                if (c.owner === u.id || u.role === 'lead')
                  buttons += cmd('移交圈主', 'members', { ...a, mode: 'transfer' }, 'link')
              }
              if (admin && m.role === '成员')
                buttons += b
                  ? cmd('解除禁言', 'punish', { ...a, hours: 0 }, 'link')
                  : open('禁言', 'ban', a, 'link danger')
              if (admin && m.role === '成员')
                buttons += blocked
                  ? cmd('恢复访问', 'restrict', { ...a, active: false }, 'link')
                  : open('禁止访问', 'restrict', a, 'link danger')
              if (ops) buttons += open('发补签卡', 'award', a, 'link')
              if (u.role === 'lead')
                buttons += cmd(
                  c.supporters.includes(m.user) ? '取消支持者' : '设为支持者',
                  'supporter',
                  { ...a, active: !c.supporters.includes(m.user) },
                  'link',
                )
              return [
                who(m.user),
                h(m.role),
                m.days,
                m.points,
                blocked
                  ? tag('禁止访问', 'red')
                  : b
                    ? tag('禁言至 ' + time(b.until), 'red')
                    : tag('正常', 'green'),
                buttons || '—',
              ]
            }),
          ),
        ) +
        (admin
          ? block(
              '近期治理记录',
              '',
              rows(
                ['时间', '执行人', '操作', '对象', '原因'],
                c.history.map((v) => [
                  time(v.at),
                  who(v.actor),
                  h(
                    {
                      block: '禁止访问',
                      restore: '恢复访问',
                      mute: '禁言',
                      unmute: '解除禁言',
                      publish: '通过',
                      pin: '置顶',
                      hide: '隐藏',
                      show: '恢复',
                      grant: '授权',
                      revoke: '撤销管理',
                    }[v.mode] ??
                      (v.mode || '更新词表'),
                  ),
                  v.target ? who(v.target) : v.ids.length + ' 条',
                  h(v.reason),
                ]),
              ),
            )
          : '')
      )
    }
    case '签到': {
      const w = c.wallet
      const cells = Array.from({ length: Math.max(7, c.window + 1) }, (_, i) => {
        const d = new Date(Date.parse(home.day) - 86400000 * i).toISOString().slice(0, 10)
        if (w.signs.includes(d)) return tag(d.slice(5) + ' 已签', 'green')
        return me && i <= c.window
          ? cmd(d.slice(5) + (i ? ' 补签' : ' 签到'), 'sign', { date: d }, i ? '' : 'primary')
          : tag(d.slice(5))
      }).join('')
      return (
        block(
          '签到日历',
          tag('连续 ' + w.streak + ' 天') +
            tag('本月 ' + w.monthDays + ' 天') +
            tag('补签卡 ' + w.balance + ' 张', 'orange'),
          `<div class="tools pad">${cells}</div>`,
        ) +
        block(
          '补签卡明细',
          '',
          rows(
            ['日期', '原因', '变动'],
            w.ledger.map((v) => [
              v.date,
              h(v.reason) + (v.target ? ' · ' + v.target : ''),
              v.amount > 0 ? '+' + v.amount : v.amount,
            ]),
          ),
        )
      )
    }
    case '奖励':
      return [
        ['tasks', '任务中心'],
        ['benefits', '热度权益'],
        ['badges', '圈子勋章'],
      ]
        .map(([key, title]) =>
          block(
            title,
            ops ? open('＋ 新建', 'rule', { list: key }) : '',
            rows(
              ['名称', '条件', '奖励', '操作'],
              c[key].map((t) => {
                const a = { id: t.id, list: key }
                const action =
                  key === 'badges'
                    ? t.owned
                      ? cmd(wornText(t), 'wear', { id: c.wallet.worn === t.id ? null : t.id }, 'link')
                      : '未获得'
                    : t.claimable && me
                      ? cmd('领取', 'claim', a, 'primary')
                      : '暂不可领'
                function wornText(t) {
                  return c.wallet.worn === t.id ? '摘下' : '佩戴'
                }
                return [
                  h(t.name),
                  h(names[t.rule]) + ' · ' + (t.progress ?? t.current ?? c.heat) + ' / ' + t.threshold,
                  key === 'badges' ? '勋章' : t.reward + ' 张补签卡',
                  ops
                    ? open('编辑', 'rule', a, 'link') +
                      cmd('删除', 'rule', { ...a, remove: true }, 'link danger')
                    : action,
                ]
              }),
            ),
          ),
        )
        .join('')
    case '活动':
      return block(
        '报名与核销',
        admin ? open('＋ 发起活动', 'event', {}, 'primary') : '',
        stack(
          c.activities.map((a) => {
            const r = a.registrations.find((v) => v.user === u.id)
            const ready = !a.cancelled && home.now < a.end
            const arg = { id: a.id }
            const edit =
              admin && ready
                ? open('编辑', 'event', arg) +
                  open('核销', 'attendance', arg) +
                  cmd('取消活动', 'event', { ...arg, cancel: true }, 'danger')
                : ''
            let join = ''
            if (me && ready) {
              if (r && ['accepted', 'pending'].includes(r.state))
                join = r.checked
                  ? tag('已到场', 'green')
                  : (r.ticket
                      ? (!r.expires || r.expires > home.now
                          ? '<img class="pass" alt="签到二维码" src="/api/circles/' +
                            c.id +
                            '/pass?id=' +
                            a.id +
                            '"><code>' +
                            h(r.ticket) +
                            '</code>'
                          : tag('已过期')) + cmd('刷新凭证', 'ticket', { id: a.id }, 'link')
                      : tag('审核中')) + cmd('取消报名', 'register', { ...arg, cancel: true })
              else if (a.filled < a.capacity && home.now < a.deadline)
                join = open('立即报名', 'register', arg, 'primary')
            }
            const roster = admin
              ? rows(
                  ['报名人', '报名资料', '状态', '审核'],
                  a.registrations.map((v) => {
                    const verdict = (text, value) =>
                      cmd(text, 'auditRegistration', { ...arg, registration: v.id, verdict: value }, 'link')
                    return [
                      who(v.user),
                      h(v.answers.join(' · ')) +
                        (v.material
                          ? '<a class="button" href="/api/images/' +
                            h(v.material) +
                            '" target="_blank" rel="noopener">附件</a>'
                          : ''),
                      v.checked ? '已核销' : stateTag(v.state),
                      ready && v.state === 'pending'
                        ? verdict('通过', 'accepted') + verdict('驳回', 'rejected')
                        : '—',
                    ]
                  }),
                  '暂无报名',
                )
              : ''
            return `<article class="story"><div class="bar"><h3>${h(a.name)} ${tag(a.cancelled ? '已取消' : ready ? a.filled + ' / ' + a.capacity + ' 人' : '已结束')}</h3><div class="tools">${edit}</div></div>
        <small>${time(a.start)} – ${time(a.end)}　${h(a.venue)}</small>
        ${a.cover ? `<img class="attached" alt="活动封面" src="/api/images/${h(a.cover)}">` : ''}
        <p>${h(a.description)}</p><div class="tools">${join}</div>${roster}</article>`
          }),
        ),
      )
    case '群聊':
      return block(
        '群聊绑定',
        admin ? open('＋ 绑定群聊', 'group') : '',
        rows(
          ['群聊', '状态', '订阅人数', '同步时间', '操作'],
          c.groups.map((g) => {
            const run = (text, mode) => cmd(text, 'group', { id: g.id, mode }, 'link')
            return [
              h(g.name) + (g.ref ? '<small class="line">' + h(g.ref) + '</small>' : ''),
              stateTag(g.status),
              g.followers,
              time(g.synced),
              (ops && g.status === 'pending' ? run('通过', 'approve') + run('驳回', 'reject') : '') +
                (me && g.status === 'live'
                  ? g.following
                    ? run('取消订阅', 'unfollow')
                    : run('订阅', 'follow')
                  : '') +
                (ops || c.owner === u.id || g.owner === u.id ? run('解绑', 'unbind') : ''),
            ]
          }),
        ),
      )
    case '榜单':
      return block(
        '成员贡献榜',
        Object.entries({ day: '今日', week: '本周', month: '本月', all: '累计' })
          .map(([k, v]) => btn(v, 'period', { k }, period === k ? 'chosen' : 'subtle'))
          .join(''),
        rows(
          ['排名', '成员', '贡献值'],
          c.board.map((v) => [v.rank, who(v.user), v.points]),
        ),
      )
    case '企划': {
      const toggle = (op, v) =>
        cmd(v.disabled ? '启用' : '停用', op, { id: v.id, disabled: !v.disabled }, 'link')
      const labels = {
        sign: '签到',
        post: '发布',
        both: '签到与发布',
        heat: '热度',
        support: '支持者',
        live: '直播',
        album: '专辑',
        highlight: '精选',
        recommendation: '推荐',
        banner: '横幅',
      }
      const permissions = ops || c.owner === u.id
      return (
        (ops || c.programs?.length
          ? block(
              '子社群',
              ops ? open('推荐与权益策略', 'policy') + open('＋ 新建子社群', 'program') : '',
              rows(
                ['名称', '关联任务', '操作'],
                c.programs.map((v) => [
                  h(v.name),
                  c.tasks
                    .filter((t) => v.tasks.includes(t.id))
                    .map((t) => h(t.name))
                    .join('、') || '—',
                  ops
                    ? open('编辑', 'program', { id: v.key }, 'link')
                    : btn('查看奖励', 'tab', { x: '奖励' }, 'link'),
                ]),
              ),
            )
          : '') +
        block(
          '限时任务',
          ops ? open('＋ 发布任务', 'campaign', {}, 'primary') : '',
          rows(
            ['名称', '目标', '剩余名额', '奖励', '结束时间', '操作'],
            c.campaigns.map((v) => [
              h(v.title),
              h(labels[v.goal]) + ' ' + v.current + ' / ' + v.threshold,
              v.left,
              v.reward + ' 张补签卡',
              time(v.end),
              ops
                ? toggle('campaign', v)
                : v.claimed
                  ? tag('已领取', 'green')
                  : v.claimable
                    ? cmd('领取奖励', 'redeem', { id: v.id }, 'primary')
                    : tag('待完成'),
            ]),
          ),
        ) +
        block(
          '展示位',
          ops ? open('＋ 新建展示位', 'placement') : '',
          rows(
            ['标题', '类型', '说明', '开始时间', '结束时间', '操作'],
            c.placements.map((v) => [
              h(v.title),
              h(labels[v.kind]),
              h(v.details),
              time(v.start),
              time(v.end),
              ops ? toggle('placement', v) : '—',
            ]),
          ),
        ) +
        (permissions
          ? block(
              '发言设置',
              '',
              Object.entries({ posting: '投稿', commenting: '评论' })
                .map(([key, label]) =>
                  cmd((c.switches[key] ? '暂停' : '开启') + label, 'switches', {
                    key,
                    enabled: !c.switches[key],
                  }),
                )
                .join(' '),
            )
          : '') +
        (ops
          ? block(
              '推荐与同步',
              open('导入候选', 'candidates') +
                open('推荐顺序', 'curate') +
                (u.role === 'lead' ? cmd('重算并更新索引', 'rebuild', { ids: [c.id] }) : ''),
              rows(
                ['外部实体', '编号', '操作'],
                home.entities.map((v) => [
                  h(v.name),
                  h(v.id),
                  cmd(
                    c.links.includes(v.id) ? '解除关联' : '关联',
                    'link',
                    { id: v.id, active: !c.links.includes(v.id) },
                    'link',
                  ),
                ]),
                '在实体目录录入后可关联到此处',
              ),
            )
          : '')
      )
    }
    case '经营':
      return ['calendar', 'goods']
        .filter((k) => admin || c.tabs.includes(k === 'goods' ? '商品' : '日程'))
        .map((list) =>
          block(
            list === 'calendar' ? '圈子日程' : '商品橱窗',
            ops ? open('＋ 新建', 'directory', { list }) : '',
            rows(
              ['名称', '说明', list === 'calendar' ? '时间' : '售价', '操作'],
              c[list].map((v) => {
                const a = { list, id: v.id }
                return [
                  h(v.title),
                  h(v.details),
                  v.when ? time(v.when) : '¥' + (v.price / 100).toFixed(2) + (v.available ? '' : ' · 已下架'),
                  ops
                    ? open('编辑', 'directory', a, 'link') +
                      cmd('删除', 'directory', { ...a, remove: true }, 'link danger')
                    : list === 'calendar' && me && v.when > home.now
                      ? cmd(
                          v.reserved ? '取消预约' : '预约提醒',
                          'reserve',
                          { id: v.id, active: !v.reserved },
                          'link',
                        )
                      : '—',
                ]
              }),
            ),
          ),
        )
        .join('')
    case '消息':
      return (
        block(
          '我的消息',
          cmd('全部已读', 'read'),
          rows(
            ['内容', '时间', '状态'],
            c.inbox.map((v) => [
              h(v.message),
              time(v.created),
              v.read ? '已读' : cmd('标为已读', 'read', { id: v.id }, 'link'),
            ]),
          ),
        ) +
        block(
          '圈子公告',
          admin ? open('＋ 发布公告', 'announce') : '',
          rows(
            ['公告', '发布时间'],
            c.announcements.map((v) => [h(v.text), time(v.due)]),
          ),
        )
      )
    default:
      return ''
  }
}
