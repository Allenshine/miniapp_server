import { account, day, id, makeCircle, oneDay, wallet, score } from './core.mjs'
import { perform } from './service.mjs'
import { unlock } from './engagement.mjs'
import { drain } from './jobs.mjs'

const sample = [
  [
    '海岸放映厅',
    '影视',
    '#2855bd',
    '收藏独立影像，分享每次散场后的余温。',
    '周末一起去看海边的露天电影吗？带上折叠椅就好。',
  ],
  [
    '回声邮局',
    '音乐人',
    '#dd6848',
    '听见远方的声音，交换手写的歌单。',
    '最近在循环一张木吉他专辑，想听听大家的春日歌单。',
  ],
  [
    '迟夏乐队',
    '团体',
    '#387c69',
    '一起追现场，也记录排练室里的日常。',
    '排练日记更新啦，这一次我们换了新的鼓点。',
  ],
  ['漫游摄影社', '兴趣', '#855ec6', '给路过的街巷写一封影像信。', '来征集本月的城市夜景，手机和相机都可以。'],
  ['阿弦的电台', '主播', '#bc526c', '每周五晚的声音小聚。', '下次直播的主题是回家的路，欢迎投稿。'],
  ['北纬三十度', '兴趣', '#276a88', '用脚步记录每段不同的风景。', '本周步道已开放，请带好水壶和防晒用品。'],
  ['微光合唱团', '团体', '#966233', '和声练习，共同排演。', '招募新声部，欢迎试听。'],
]
export function seed(db, now = Date.now()) {
  if (db.one('SELECT id FROM circles LIMIT 1')) return
  db.tx(() => {
    sample.forEach(([name, type, color, bio, body], i) => {
      const c = makeCircle(
        {
          name,
          type,
          color,
          bio,
          entity: 'art-' + (1700 + i),
          owner: 'host',
          fanName: '同路人',
          status: i === 6 ? 'offline' : i === 4 ? 'limited' : 'live',
          audience: ['fan'],
        },
        now - i * 2800000,
        'island-' + (i + 1),
      )
      c.admins = ['helper']
      c.members.push('fan', 'helper')
      if (i % 2 === 0) c.members.push('guest')
      c.badges.push({ id: id(), name: '一周同行', rule: 'streak', threshold: 7, auto: false })
      c.tasks.push({
        id: id(),
        name: '签到领补签卡',
        rule: 'sign',
        threshold: 1,
        reward: 1,
        limit: 4,
        repeat: true,
      })
      c.tasks.push({
        id: id(),
        name: '发表一篇动态',
        rule: 'post',
        threshold: 1,
        reward: 2,
        limit: 2,
        repeat: false,
      })
      c.benefits.push({ id: id(), name: '同行热度礼', rule: 'heat', threshold: 50, reward: 1 })
      c.calendar.push({
        id: id(),
        title: '周末线上见面会',
        details: '在圈子里一起聊聊近况',
        when: now + 2 * oneDay,
      })
      c.groups.push({
        id: id(),
        name: name + ' · 通知群',
        ref: 'club-' + i,
        owner: 'host',
        status: 'live',
        subscribers: ['helper'],
        synced: now,
      })
      c.activities.push({
        id: id(),
        name: '周末同好交流会',
        description: '带一个小故事，认识一位新朋友。',
        venue: '线上',
        creator: 'host',
        start: now - oneDay,
        end: now + 7 * oneDay,
        deadline: now + 6 * oneDay,
        capacity: 12,
        fields: ['你的昵称'],
        registrations: [],
        review: true,
        cancelled: null,
      })
      for (const uid of c.members) {
        const w = wallet(c, uid)
        for (let n = 1; n <= Math.max(1, 8 - i - (uid === 'fan' ? 3 : 0)); n++) {
          if (uid === 'fan' && n === 1) continue
          w.signs.push(day(now, -n))
          score(c, uid, now - n * oneDay, 'sign', 5, 'sign:' + day(now, -n))
        }
        if (uid === 'host') {
          w.signs.push(day(now))
          score(c, uid, now, 'sign', 5, 'sign:' + day(now))
        }
        unlock(c, uid, now)
      }
      c.entries.push({
        id: id(),
        kind: 'post',
        user: 'host',
        body,
        created: now - 2 * oneDay,
        published: now - 2 * oneDay,
        title: '',
        media: '',
        parent: null,
        likes: ['helper'],
        state: 'published',
        featured: true,
      })
      if (i % 3 === 0)
        c.entries.push({
          id: id(),
          kind: 'post',
          user: 'fan',
          body: '整理了一份新朋友入门指南，欢迎补充！',
          created: now - 60000,
          title: '',
          media: '',
          parent: null,
          likes: [],
          state: 'pending',
          featured: false,
        })
      db.put('circles', c)
      db.index(c)
    })
  })
  perform(
    db,
    account('ops'),
    'propose',
    {
      reason: '更新圈子简介',
      changes: [
        { circle: 'island-2', version: 1, data: { bio: '写下你今天听到的好声音。每周三交换一首新歌。' } },
      ],
    },
    null,
    now,
  )
  drain(db, now, true)
}
