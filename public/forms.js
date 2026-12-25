import { h, names } from './panels.js'
const field = (key, label, value = '', type = 'text', extra = 'required') =>
  `<label>${h(label)}<input type="${type}" name="${key}" value="${h(value)}" ${extra}></label>`
const text = (key, label, v = '', required = true) =>
  `<label>${h(label)}<textarea name="${key}" rows="3" ${required ? 'required' : ''}>${h(v)}</textarea></label>`
const select = (key, label, options, v) =>
  `<label>${h(label)}<select name="${key}">${Object.entries(options)
    .map(([k, s]) => `<option value="${h(k)}" ${v === k ? 'selected' : ''}>${h(s)}</option>`)
    .join('')}</select></label>`
const yes = (key, label, value) =>
  `<label class="check"><input type="checkbox" name="${key}" ${value ? 'checked' : ''}>${h(label)}</label>`
const list = (raw) =>
  raw
    .split(/[,，\n]/)
    .map((v) => v.trim())
    .filter(Boolean)
const picture = (label) => field('file', label, '', 'file', 'accept="image/jpeg,image/png,image/webp"')
const date = (key, label, ts) =>
  field(key, label, new Date(ts + 8 * 3600000).toISOString().slice(0, 16), 'datetime-local')
const parse = (v) => Date.parse(v + ':00+08:00')
const lookup = (rows, id) => rows.find((v) => v.id === id)
const options = (keys) => Object.fromEntries(keys.map((k) => [k, names[k] ?? k]))
export function formFor(s, arg) {
  const { c, home } = s,
    { kind, id, list: key, user } = arg,
    now = Date.now(),
    u = home.viewer
  const form = (title, html, op, build = (x) => x, save = '确认') => ({ title, html, op, build, save })
  const roleNames = Object.fromEntries(home.accounts.filter((v) => v.role === 'fan').map((x) => [x.id, x.name]))
  switch (kind) {
    case 'entity':
      return form(
        '录入实体',
        field('id', '实体编号') +
          field('name', '名称') +
          select('type', '类型', options(['音乐人', '团体', '影视', '兴趣', '主播'])),
        'entity',
      )
    case 'campaign':
    case 'placement': {
      const task = kind === 'campaign'
      return form(
        task ? '发布限时任务' : '新增展示位',
        field('title', '标题') +
          date('start', '开始时间（北京）', now) +
          date('end', '结束时间（北京）', now + 7 * 86400000) +
          (task
            ? select('goal', '达成条件', {
                sign: '累计签到',
                post: '发布内容',
                both: '签到和发布',
                heat: '热度',
                support: '支持者',
              }) +
              field('threshold', '目标', 1, 'number') +
              field('capacity', '名额', 100, 'number') +
              field('reward', '奖品（补签卡）', 1, 'number')
            : select('kind', '展示类型', {
                live: '直播',
                banner: '横幅',
                album: '专辑',
                highlight: '精选',
                recommendation: '推荐',
              }) +
              select('audience', '可见范围', { all: '全体', joined: '圈内成员', supporters: '支持者' }) +
              field('position', '从第几项开始插入（从 0 起）', 0, 'number') +
              text('details', '说明')),
        kind,
        (x) => ({
          ...x,
          start: parse(x.start),
          end: parse(x.end),
          ...(task
            ? { threshold: +x.threshold, capacity: +x.capacity, reward: +x.reward }
            : { position: +x.position }),
        }),
      )
    }
    case 'curate':
      return form(
        '推荐顺序',
        text(
          'items',
          '按顺序填写内容编号，每行一个',
          c.entries
            .filter((v) => v.state === 'published' && !v.hidden)
            .map((v) => v.id)
            .join('\n'),
        ) + date('until', '生效至（北京）', now + 86400000),
        'curate',
        (x) => ({ items: list(x.items), until: parse(x.until) }),
      )
    case 'candidates':
      return form(
        '导入候选动态',
        text('items', '每行输入一个外部编号和正文，以空格分隔'),
        'candidates',
        (x) => ({
          items: x.items
            .trim()
            .split(/\n+/)
            .map((line) => {
              const [reference, ...words] = line.trim().split(/\s+/)
              return { reference, body: words.join(' '), kind: 'post' }
            }),
        }),
      )
    case 'circle': {
      const current = arg.original ?? {},
        data = current.config ?? {
          owner: 'host',
          color: '#355bcc',
          status: 'live',
          reviewPosts: true,
          window: 7,
          fanName: '同行者',
          tabs: ['动态', '讨论', '活动', '群聊', '日程', '榜单', '商品', '资讯'],
          audience: [],
        }
      return form(
        current.id ? '编辑圈子' : '新建圈子',
        field('name', '圈子名称', data.name) +
          field('entity', '关联实体编号', data.entity, 'text', 'required list="directory"') +
          '<datalist id="directory">' +
          home.entities.map((v) => '<option value="' + h(v.id) + '">' + h(v.name) + '</option>').join('') +
          '</datalist>' +
          select('type', '类型', options(['音乐人', '团体', '影视', '兴趣', '主播']), data.type) +
          select('status', '可见状态', options(['live', 'limited', 'offline']), data.status) +
          select('owner', '圈主', roleNames, data.owner) +
          field('fanName', '粉丝称呼', data.fanName) +
          field('window', '可补签天数', data.window, 'number', 'required min="0" max="31"') +
          field('color', '主题色', data.color, 'color') +
          text('bio', '简介', data.bio, false) +
          picture('背景图（可选，最大 2 MB）') +
          '<fieldset><legend>成员可见栏目</legend>' +
          ['动态', '讨论', '活动', '群聊', '日程', '榜单', '商品', '资讯']
            .map((k) => yes('tab_' + k, k, data.tabs.includes(k)))
            .join('') +
          '</fieldset>' +
          `<fieldset><legend>指定可见成员</legend>${Object.entries(roleNames)
            .map(([id, label]) => yes('audience_' + id, label, data.audience.includes(id)))
            .join('')}</fieldset>` +
          yes('reviewPosts', '投稿需先审核', data.reviewPosts) +
          text('reason', '变更原因', '', false),
        'propose',
        (x) => ({
          reason: x.reason,
          changes: [
            {
              circle: current.id,
              version: current.version,
              data: {
                name: x.name,
                entity: x.entity,
                type: x.type,
                status: x.status,
                owner: x.owner,
                bio: x.bio,
                color: x.color,
                fanName: x.fanName,
                tabs: ['动态', '讨论', '活动', '群聊', '日程', '榜单', '商品', '资讯'].filter(
                  (k) => x['tab_' + k],
                ),
                audience: Object.keys(roleNames).filter((id) => x['audience_' + id]),
                window: +x.window,
                reviewPosts: !!x.reviewPosts,
                background: x.file || data.background || '',
              },
            },
          ],
        }),
        '提交审核',
      )
    }
    case 'bulk':
      return form(
        '批量建圈',
        text('items', '每行填写圈名、实体编号、类型，用逗号或制表符隔开') +
          '<small>例如　星河合唱团，band-208，团体<br>支持从表格粘贴，最多 100 行。任意一行无效将整批取消。</small>' +
          text('reason', '变更原因', '', false),
        'propose',
        (x) => ({
          reason: x.reason,
          changes: x.items
            .trim()
            .split(/\r?\n/)
            .map((line) => {
              const [name, entity, type, ...more] = line.split(/[,，\t]/).map((v) => v.trim())
              if (more.length || !name || !entity) throw Error('请检查每行的圈名和实体编号')
              return { data: { name, entity, type: type || '音乐人' } }
            }),
        }),
        '整批提审',
      )
    case 'batchConfig':
      return form(
        '批量调整配置',
        select('review', '投稿审核', { '': '保持原设置', yes: '开启', no: '关闭' }) +
          field('window', '补签天数，留空不改', '', 'number', 'min="0" max="31"') +
          picture('统一背景，留空不改') +
          text('reason', '变更原因'),
        'propose',
        (x) => {
          const data = {}
          if (x.review) data.reviewPosts = x.review === 'yes'
          if (x.window !== '') data.window = +x.window
          if (x.file) data.background = x.file
          if (!Object.keys(data).length) throw Error('请至少选择一项')
          return { reason: x.reason, changes: arg.items.map((row) => ({ ...row, data })) }
        },
        '提交审核',
      )
    case 'policy': {
      const v = c.config.policy
      return form(
        '推荐与权益策略',
        field('exposure', '个性化排序比例（%）', v.exposure, 'number', 'required min="0" max="100"') +
          field('prefix', '优先推荐数量', v.prefix, 'number') +
          field('interval', '插卡间距', v.interval, 'number') +
          field('monthlyCap', '任务每月总发卡上限，0 表示不限', v.monthlyCap, 'number') +
          yes('hideAdmins', '向普通成员隐藏管理员身份', v.hideAdmins) +
          text('reason', '变更原因'),
        'propose',
        (x) => ({
          reason: x.reason,
          changes: [
            {
              circle: c.id,
              version: c.version,
              data: {
                policy: {
                  ...v,
                  exposure: +x.exposure,
                  prefix: +x.prefix,
                  interval: +x.interval,
                  monthlyCap: +x.monthlyCap,
                  hideAdmins: !!x.hideAdmins,
                },
              },
            },
          ],
        }),
        '提交审核',
      )
    }
    case 'program': {
      const p = c.programs.find((v) => v.key === id)
      return form(
        '子社群配置',
        field('key', '编号', p?.key ?? '', 'text', p ? 'readonly' : 'required') +
          field('name', '名称', p?.name) +
          select('status', '状态', { draft: '草稿', live: '开放', offline: '下线' }, p?.status ?? 'draft') +
          text('entities', '关联实体编号，每行一个', p?.entities.join('\n') ?? c.entity) +
          '<fieldset><legend>关联任务</legend>' +
          c.tasks.map((v) => yes('rule_' + v.id, v.name, p?.tasks.includes(v.id))).join('') +
          '</fieldset>' +
          (p ? yes('remove', '删除此子社群', false) : '') +
          text('reason', '变更原因'),
        'propose',
        (x) => {
          const programs = c.programs.filter((v) => v.key !== id)
          if (!x.remove)
            programs.push({
              key: x.key,
              name: x.name,
              status: x.status,
              entities: list(x.entities),
              tasks: c.tasks.filter((v) => x['rule_' + v.id]).map((v) => v.id),
            })
          return { reason: x.reason, changes: [{ circle: c.id, version: c.version, data: { programs } }] }
        },
        '提交审核',
      )
    }
    case 'batchStatus':
      return form(
        '批量修改状态',
        select('status', '可见状态', options(['live', 'offline'])) + text('reason', '变更原因'),
        'propose',
        (x) => ({ reason: x.reason, changes: arg.items.map((v) => ({ ...v, data: { status: x.status } })) }),
        '提交审核',
      )
    case 'decision':
      return form('驳回申请', text('note', '驳回原因'), 'decide', (x) => ({
        id,
        verdict: 'rejected',
        note: x.note,
      }))
    case 'words':
      return form(
        '屏蔽词管理',
        text(
          'words',
          '每行一个词，留空可清除',
          c.words[u.role === 'fan' ? 'community' : 'staff'].join('\n'),
          false,
        ) + '<small>只更新当前管理端的词表，两端的屏蔽词都会用于投稿检查。</small>',
        'vocabulary',
        (x) => ({ words: list(x.words) }),
      )
    case 'title':
      return form('修改粉丝称呼', field('name', '粉丝称呼', c.fanName), 'fanTitle')
    case 'award':
      return form(
        '发补签卡',
        field('amount', '发放数量', 1, 'number') +
          field('reason', '发放原因') +
          field('reference', '唯一业务编号', crypto.randomUUID()),
        'award',
        (x) => ({ ...x, amount: +x.amount, user }),
      )
    case 'restrict':
      return form('禁止访问当前圈子', text('reason', '原因'), 'restrict', (x) => ({
        user,
        active: true,
        reason: x.reason,
      }))
    case 'ban':
      return form(
        '禁言成员',
        field('hours', '禁言时长（小时）', 24, 'number') + field('reason', '原因'),
        'punish',
        (x) => ({ ...x, hours: +x.hours, user }),
      )
    case 'reject':
      return form('驳回投稿', text('reason', '驳回原因'), 'moderate', (x) => ({
        id,
        mode: 'reject',
        reason: x.reason,
      }))
    case 'comment':
      return form('发布评论', text('body', '评论内容'), 'submit', (x) => ({
        ...x,
        kind: 'comment',
        parent: id,
      }))
    case 'post':
      return form(
        '发布内容',
        select(
          'kind',
          '分类',
          options(['post', 'video', 'song', ...(c.managing ? ['news', 'appearance'] : [])]),
        ) +
          field('title', '标题（资讯必填）', '', 'text', '') +
          text('body', '正文') +
          picture('附图（可选）') +
          field(
            'clip',
            '视频或音乐附件（可选，最大 24 MB）',
            '',
            'file',
            'accept="video/mp4,video/webm,audio/mpeg,audio/mp4,audio/wav"',
          ),
        'submit',
        (x) => ({ kind: x.kind, title: x.title, body: x.body, media: x.file, attachment: x.clip }),
        '发布',
      )
    case 'announce':
      return form(
        '发布公告',
        text('text', '公告内容') +
          field('when', '定时发送（北京时间，留空立即发送）', '', 'datetime-local', ''),
        'announce',
        (x) => ({ text: x.text, when: x.when ? parse(x.when) : undefined }),
      )
    case 'group':
      return form('绑定群聊', field('name', '群聊名称') + field('ref', '群聊编号'), 'group', (x) => ({
        ...x,
        mode: 'bind',
      }))
    case 'rule': {
      const r = lookup(c[key], id) ?? {}
      return form(
        '配置' + { tasks: '任务', benefits: '热度权益', badges: '勋章' }[key],
        field('name', '名称', r.name) +
          (key === 'benefits'
            ? ''
            : select(
                'rule',
                '达成方式',
                options(['sign', 'streak', 'post', 'video', 'comment', 'event', 'points', 'support']),
                r.rule,
              )) +
          field('threshold', '达标值', r.threshold ?? 1, 'number') +
          (key === 'badges'
            ? yes('auto', '自动佩戴', r.auto)
            : field('reward', '补签卡奖励', r.reward ?? 1, 'number')) +
          (key === 'tasks'
            ? field('minLikes', '投稿或视频的最低点赞数', r.minLikes ?? 0, 'number') +
              field('limit', '每月最多领取张数', r.limit ?? 5, 'number') +
              yes('repeat', '每达标一次可重复领取', r.repeat)
            : ''),
        'rule',
        (x) => ({
          id,
          list: key,
          name: x.name,
          rule: x.rule,
          threshold: +x.threshold,
          reward: x.reward ? +x.reward : undefined,
          limit: x.limit ? +x.limit : undefined,
          minLikes: +(x.minLikes ?? 0),
          repeat: !!x.repeat,
          auto: !!x.auto,
        }),
      )
    }
    case 'directory': {
      const r = lookup(c[key], id) ?? {}
      return form(
        key === 'calendar' ? '编辑日程' : '编辑商品',
        field('title', '名称', r.title) +
          text('details', '说明', r.details, false) +
          (key === 'calendar'
            ? date('when', '北京时间', r.when ?? now + 86400000)
            : field('price', '售价（分）', r.price ?? 100, 'number') +
              yes('available', '上架', r.available !== false)),
        'directory',
        (x) => ({
          ...x,
          id,
          list: key,
          when: x.when ? parse(x.when) : undefined,
          price: x.price ? +x.price : undefined,
          available: !!x.available,
        }),
      )
    }
    case 'event': {
      const a = lookup(c.activities, id) ?? {}
      return form(
        id ? '编辑活动' : '发起活动',
        field('name', '活动名称', a.name) +
          field('venue', '地点', a.venue, 'text', '') +
          date('start', '开始时间（北京）', a.start ?? now + 3600000) +
          date('end', '结束时间（北京）', a.end ?? now + 7200000) +
          date('deadline', '报名截止（北京）', a.deadline ?? now + 3600000) +
          field('capacity', '名额', a.capacity ?? 20, 'number') +
          text('description', '活动介绍', a.description, false) +
          text(
            'fields',
            '每行一个问题，可用 | 列出选项，如「场次|上午|下午」',
            a.fields?.map((v, i) => [v, ...(a.options?.[i] ?? [])].join('|')).join('\n'),
            false,
          ) +
          select(
            'material',
            '报名附件',
            { none: '无需附件', image: '图片', video: '视频', audio: '音频' },
            a.material ?? 'none',
          ) +
          picture('活动封面') +
          yes('review', '报名需要审核', a.review),
        'event',
        (x) => ({
          id,
          name: x.name,
          venue: x.venue,
          description: x.description,
          material: x.material,
          fields: list(x.fields).map((v) => v.split('|')[0]),
          options: list(x.fields).some((v) => v.includes('|'))
            ? list(x.fields).map((v) => v.split('|').slice(1))
            : [],
          start: parse(x.start),
          end: parse(x.end),
          deadline: parse(x.deadline),
          capacity: +x.capacity,
          review: !!x.review,
          cover: x.file || a.cover || '',
        }),
      )
    }
    case 'register': {
      const a = lookup(c.activities, id)
      return form(
        '报名 · ' + a.name,
        (a.material === 'image'
          ? picture('上传报名图片')
          : ['video', 'audio'].includes(a.material)
            ? field('clip', '上传报名' + (a.material === 'video' ? '视频' : '音频'), '', 'file')
            : '') +
          a.fields
            .map((k, i) =>
              a.options?.[i]?.length
                ? select('f' + i, k, Object.fromEntries(a.options[i].map((v) => [v, v])))
                : field('f' + i, k),
            )
            .join('') || '<p>确认报名本次活动？</p>',
        'register',
        (x) => ({ id, material: x.file || x.clip, answers: a.fields.map((_, i) => x['f' + i]) }),
        '确认报名',
      )
    }
    case 'attendance':
      return form('核销活动签到', field('ticket', '成员出示的签到凭证'), 'attendance', (x) => ({
        id,
        ticket: x.ticket,
      }))
    default:
      throw Error('未找到表单')
  }
}
