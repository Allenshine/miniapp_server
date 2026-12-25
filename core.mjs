import { randomUUID } from 'node:crypto'

export const id = () => randomUUID().replaceAll('-', '').slice(0, 20)
export const day = (now, offset = 0) => new Date(now + 28800000 + 86400000 * offset).toISOString().slice(0, 10)
export const dayNumber = (date) => Date.parse(date + 'T00:00:00Z') / 86400000
export const month = (now) => day(now).slice(0, 7)
export const oneDay = 86400000
export class Problem extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
export function check(ok, message, status) {
  if (!ok) throw new Problem(message, status)
}
export const can = (test, message = '当前身份没有操作权限') => check(test, message, 403)
export function str(value, max = 80, min = 1) {
  check(typeof value === 'string', '需要文本字段')
  const clean = value.trim().normalize('NFC')
  check(
    clean.length >= min && clean.length <= max && !/[\u0000-\u0008\u000b-\u001f]/.test(clean),
    '文本长度需在 ' + min + ' 到 ' + max + ' 字符之间',
  )
  return clean
}
export function num(value, lo = 0, hi = 1000000) {
  check(Number.isSafeInteger(value) && value >= lo && value <= hi, '请输入 ' + lo + ' 至 ' + hi + ' 之间的整数')
  return value
}
export function choose(value, values) {
  check(values.includes(value), '选项无效')
  return value
}
export function dateText(value) {
  check(
    typeof value === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(value) &&
      Number.isInteger(dayNumber(value)) &&
      new Date(dayNumber(value) * oneDay).toISOString().startsWith(value),
    '日期无效',
  )
  return value
}
export function strings(arr, max = 20, length = 40) {
  check(Array.isArray(arr) && arr.length <= max, '列表格式或数量不正确')
  return [...new Set(arr.map((v) => str(v, length)))]
}
export function find(rows, key) {
  const row = rows.find((item) => item.id === key)
  check(row, '未找到对应记录', 404)
  return row
}
export const accounts = [
  { id: 'ops', name: '林映', role: 'operator', title: '运营编辑' },
  { id: 'lead', name: '温乔', role: 'lead', title: '运营主管' },
  { id: 'audit', name: '远舟', role: 'lead', title: '复核主管' },
  { id: 'host', name: '石青', role: 'fan', title: '圈主' },
  { id: 'helper', name: '七月', role: 'fan', title: '管理员' },
  { id: 'fan', name: '小满', role: 'fan', title: '成员' },
  { id: 'guest', name: '阿云', role: 'fan', title: '访客' },
]
export const account = (key) => find(accounts, key)
export const staff = (user) => ['operator', 'lead'].includes(user.role)
export const lead = (user) => user.role === 'lead'
export const manager = (c, u) => staff(u) || c.owner === u.id || c.admins.includes(u.id)
export function visible(c, u) {
  if (!manager(c, u) && c.blocks?.some((v) => v.user === u.id)) return false
  return manager(c, u) || c.status === 'live' || (c.status === 'limited' && c.audience.includes(u.id))
}
export const activeBan = (c, uid, now) => c.bans.find((b) => b.user === uid && b.until > now)
export function requireMember({ c, u, now }) {
  can(c.members.includes(u.id), '需要先加入圈子')
  can(!c.blocks?.some((v) => v.user === u.id), '当前用户已被限制访问')
  can(!activeBan(c, u.id, now), '当前账号处于禁言期')
}
export function cleanContent(c, input, max = 2000) {
  const value = str(input, max)
  const plain = value.normalize('NFKC').toLowerCase()
  check(
    ![...c.words.staff, ...c.words.community].some((w) => plain.includes(w.normalize('NFKC').toLowerCase())),
    '内容含屏蔽词',
  )
  return value
}
export function wallet(c, uid) {
  return (c.wallets[uid] ??= { signs: [], ledger: [], worn: null, medals: [], points: [], claims: [] })
}
export const balance = (w) => w.ledger.reduce((sum, item) => sum + item.amount, 0)
export function score(c, uid, now, kind, amount, key) {
  const points = wallet(c, uid).points
  if (!points.some((p) => p.key === key)) points.push({ kind, date: day(now), amount, key })
}
export function notify(c, uid, message, now, key = id()) {
  if (!c.inbox.some((v) => v.user === uid && v.key === key))
    c.inbox.unshift({ id: id(), user: uid, key, message, created: now, read: false })
}
export function band(c, u) {
  return staff(u) ? 'staff' : 'community'
}
export function undoAllowed(c, u, mark) {
  can(!mark || lead(u) || mark.side === band(c, u), '不能撤销另一管理端的操作')
}
export const types = ['音乐人', '团体', '影视', '兴趣', '主播']
export function rollout(input = {}) {
  check(input && typeof input === 'object' && !Array.isArray(input), '配置需为对象')
  return {
    exposure: num(input.exposure ?? 0, 0, 100),
    prefix: num(input.prefix ?? 4, 1, 25),
    interval: num(input.interval ?? 4, 1, 25),
    start: num(input.start ?? 0, 0, 8640000000000000),
    end: num(input.end ?? 8640000000000000, (input.start ?? 0) + 1, 8640000000000000),
    hideAdmins: choose(input.hideAdmins ?? false, [true, false]),
    monthlyCap: num(input.monthlyCap ?? 0, 0, 1000),
  }
}

export function validatePrograms(rows) {
  check(Array.isArray(rows) && rows.length <= 30, '子社群列表无效')
  const result = rows.map((v) => {
    check(v && typeof v === 'object', '无效社群')
    const entities = strings(v.entities, 30, 64)
    check(entities.length, '至少关联一个实体')
    const tasks = strings(v.tasks ?? [], 50, 40)
    return {
      key: str(v.key, 64),
      name: str(v.name, 60),
      entities,
      tasks,
      status: choose(v.status ?? 'live', ['draft', 'live', 'offline']),
    }
  })
  for (const col of ['key', 'name'])
    check(new Set(result.map((r) => r[col])).size === result.length, '子社群重复', 409)
  return result
}
export function config(data, base = {}) {
  check(data && typeof data === 'object' && !Array.isArray(data), '请填写圈子配置')
  const keys = [
    'name',
    'type',
    'entity',
    'status',
    'bio',
    'fanName',
    'owner',
    'audience',
    'color',
    'tabs',
    'window',
    'reviewPosts',
    'background',
    'policy',
    'programs',
  ]
  check(
    Object.keys(data).every((k) => keys.includes(k)),
    '存在未支持的配置项',
  )
  const a = {
    type: '音乐人',
    status: 'live',
    bio: '',
    fanName: '同行者',
    owner: 'host',
    audience: [],
    color: '#4864cf',
    tabs: ['动态', '讨论', '活动', '群聊', '日程', '榜单', '商品', '资讯'],
    window: 7,
    reviewPosts: true,
    background: '',
    ...base,
    ...data,
  }
  const owner = account(a.owner)
  check(!staff(owner), '请选择社区用户作为圈主')
  check(
    typeof a.reviewPosts === 'boolean' && typeof a.color === 'string' && /^#[0-9a-f]{6}$/i.test(a.color),
    '请检查审核或主题色设置',
  )
  const audience = strings(a.audience, 100)
  audience.forEach(account)
  const tabs = strings(a.tabs, 8, 12)
  check(tabs.length > 0, '至少需要一个栏目')
  tabs.forEach((v) => choose(v, ['动态', '讨论', '活动', '群聊', '日程', '商品', '榜单', '资讯']))
  return {
    name: str(a.name, 32),
    entity: str(a.entity, 64),
    type: choose(a.type, types),
    status: choose(a.status, ['live', 'limited', 'offline']),
    owner: owner.id,
    fanName: str(a.fanName, 16),
    bio: str(a.bio, 300, 0),
    color: a.color,
    tabs,
    audience,
    window: num(a.window, 0, 31),
    policy: rollout(a.policy),
    programs: validatePrograms(a.programs ?? []),
    background: str(a.background, 32, 0),
    reviewPosts: a.reviewPosts,
  }
}
export function asset(db, key, user, kind) {
  const file = db.one('SELECT owner,mime FROM artwork WHERE id=?', key)
  check(file, '找不到素材', 404)
  can(file.owner === user.id || staff(user), '请选择自己上传的素材')
  check(file.mime.startsWith(kind + '/'), '素材类型不匹配')
}
export function makeCircle(raw, now, key = id()) {
  const settings = config(raw)
  return {
    ...settings,
    id: key,
    version: 1,
    created: now,
    updated: now,
    members: [settings.owner],
    admins: [],
    words: { staff: [], community: [] },
    wallets: {},
    groups: [],
    entries: [],
    activities: [],
    inbox: [],
    benefits: [],
    bans: [],
    tasks: [],
    announcements: [],
    goods: [],
    calendar: [],
    supporters: [],
    imports: [],
    badges: [{ id: id(), name: '初次相遇', rule: 'sign', threshold: 1, auto: true }],
    ranks: [],
    seq: 0,
  }
}
