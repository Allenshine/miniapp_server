# Orbit HTTP 接口

服务默认在 `http://127.0.0.1:4180` 运行。除附件、签到二维码和分享图，响应使用 JSON。时间戳单位为毫秒，业务日期为 UTC+8 的 `YYYY-MM-DD`。

## 本地演示

以下命令在启用样例数据的全新数据库中运行，会写入一条签到记录。重复使用相同的请求编号和请求内容会得到同一条回执。

```sh
base=http://127.0.0.1:4180/api
jar=$(mktemp)
curl -sS -c "$jar" "$base/login" -H 'Content-Type: application/json' -d '{"user":"fan"}'
curl -sS -b "$jar" "$base/circles?joined=1"
curl -sS -b "$jar" "$base/actions/sign" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: sample-sign-01' -d '{"circle":"island-1"}'
curl -sS -b "$jar" "$base/circles/island-1/calendarStatus"
curl -sS -b "$jar" "$base/logout" -H 'Content-Type: application/json' -d '{}'
rm "$jar"
```

## 查询

| GET 路径 | 返回 |
|---|---|
| `/health` | 进程可用性 |
| `/api/accounts`、`/api/session` | 本地演示身份、当前会话 |
| `/api/home` | 用户、可见圈子及有权查看的审核、任务和操作记录 |
| `/api/discover`、`/api/me` | 已加入、推荐、热门，或个人投稿、消息和订阅 |
| `/api/circles?q=关键词&type=类型&joined=1` | 过滤圈子，省略 joined 可查询所有可见圈子 |
| `/api/bundle?ids=island-1,island-2` | 按指定顺序批量读取，最多 25 项 |
| `/api/circles/{circle}` | 当前用户视角的圈子详情，含个人钱包和可见内容 |
| `/api/circles/{circle}/{section}` | 下表列出的子资源 |
| `/api/actions` | 已注册写命令名称 |

列表支持 `q`、`limit`、`offset` 和 `id`。默认每页 30 行，上限 100。列表返回 `items`、`total` 和 `next`，指定 id 则返回一条记录。固定对象和活动专用查询不采用列表分页。

| section | 内容 |
|---|---|
| `posts`、`discussion`、`news`、`personal`、`stats` | 内容、评论、资讯、个人投稿、统计。personal 可指定 user |
| `profile`、`admins`、`moderation`、`keywords`、`bans` | 成员、管理员、内容管理、词表、禁言 |
| `groups`、`subscriptions`、`inbox`、`announcements` | 群聊、订阅、站内信、公告 |
| `activities`、`roster`、`questions`、`registration` | 活动、报名名单、问题、本人报名。后三项传活动 id |
| `rank`、`periods`、`badges`、`tasks`、`benefits`、`ledger` | 排名和权益。period 支持 day、week、month、all |
| `settings`、`goods`、`calendar`、`daily`、`calendarStatus`、`poster` | 栏目、商品、日程、日期聚合、签到、SVG 分享图 |

## 写操作

通过 `POST /api/actions/{命令}` 提交 JSON。除 propose、decide、callback、retry、entity、receive、rebuild、reconcile、rotate、migrateCredits、cleanup，均需要 `circle`。写入支持 `Idempotency-Key` 请求头，按用户隔离。相同请求编号用于不同操作或请求体返回 409。幂等仅对同一 JSON 序列化顺序生效。

| 命令 | 参数 |
|---|---|
| `propose` | changes 数组，每项含 data。新建需 name、entity，更新需同时提供 circle、version。可选 reason |
| `decide` | 申请 id、verdict（accepted、rejected、withdrawn）。驳回需 note |
| `membership`、`members` | mode 为 join、leave，或指定 user 后 grant、revoke、transfer |
| `punish`、`vocabulary`、`fanTitle`、`supporter` | user、hours、reason（0 小时解除），或 words 数组、name、user 和 active |
| `submit`、`react` | kind、body 及可选 title、media、attachment，评论加 parent。点赞传 id、active |
| `moderate`、`batchModerate` | id 或 ids，mode 为 publish、reject、pin、unpin、hide、show、feature、unfeature、remove。驳回需 reason |
| `sign`、`wear` | 可选补签 date，或勋章 id（null 表示摘下） |
| `rule` | list 为 badges、tasks、benefits，指定 name、threshold、rule、reward、limit、repeat、auto 中的相关字段。带 id 更新，remove 为 true 时删除 |
| `award`、`claim` | 发卡传 user、reference、amount、reason。领取传 list 和规则 id |
| `event` | name、start、end、capacity，可选 fields 数组、options 选项二维数组、material 附件类型、review、deadline、description、cover、venue。编辑带 id，取消传 id 和 cancel |
| `register`、`auditRegistration`、`attendance` | 均传活动 id。报名传 answers 数组，需要附件时传 material 文件编号，取消传 cancel。审核传 registration 和 verdict，核销传 ticket |
| `group` | mode 为 bind 时传 name 和 ref。其余模式带 id，支持 approve、reject、follow、unfollow、unbind |
| `directory` | list 为 calendar 或 goods。传 title、details 和 when 或 price（分）、available。支持 id 与 remove |
| `announce`、`read` | text 和可选 when，或传消息 id 标记已读，省略 id 标记全部 |
| `ingest`、`retry` | 手动导入传 source、sourceId、user、body。source 为 song、video、reply（加 parent）、group（加 group）。失败任务重试传任务 id |

`POST /api/login` 传 user。`POST /api/logout`、`POST /api/session/renew` 和主管执行的 `POST /api/drain` 传空对象。

`POST /api/images` 和 `POST /api/clips` 使用文件原始字节及对应 Content-Type。图片支持 PNG、JPEG、WebP，媒体支持 MP4、WebM、MP3、WAV、M4A。用返回的 id 作为 media 或 attachment。读取时在路径后追加 `/{id}`，音视频支持单段 Range 请求。

错误体为 `{"error":"原因"}`。常见状态码为 400 参数错误、401 会话失效、403 无权限、404 资源不存在、409 状态冲突、413 文件过大、415 类型错误和 416 分段范围错误。


## 聚合、分页和运维

| GET 路径 | 含义 |
|---|---|
| `/api/board?period=week&type=兴趣` | 跨圈周期榜，支持 day、week、month、all |
| `/api/highlights?period=week` | 已加入、推荐、榜单、有效横幅 |
| `/api/videos?ids=island-1,island-2` | 逐圈返回可见视频，每圈最多 20 条 |
| `/api/entities?q=北` | 运营查询实体及关联圈子 |
| `/api/search?q=周末` | 搜索圈子、已上架商品与日程，索引异步刷新 |
| `/api/system?trace=编号` | 仅运营。进程、最近事件、后台执行时间、调用记录。请求编号见登录后的 X-Trace-Id 响应头 |

另有以下 `/api/circles/{circle}/{section}` 查询。

- `feed?mode=mixed&limit=10` 返回 items 和 next。将 next 作为 cursor 请求下一页，保持 mode 不变。mode 可取 mixed、latest、discussion、video、host、mine。快照 15 分钟内有效，限同一用户和圈子，失效返回 410。翻页时可能跳过已隐藏的内容。
- `overview` 汇总资讯、音乐、直播展示位、专辑、日程和权益。`metrics?month=2026-01` 查询月投稿统计。`month?month=2026-01` 返回逐日日历。`manage`、`blocks`、`history` 需管理权限。
- `campaigns`、`placements`、`candidates` 返回任务、展示位、批量候选内容。`options?id=活动编号` 返回报名选项。`pass?id=活动编号` 只向已通过且未核销的本人返回二维码 SVG。

## 更多写命令

| 命令 | 参数及行为 |
|---|---|
| `callback` | 运营审批回调。传申请 id、instance、task、唯一 delivery、verdict，拒绝需 note。重复投递返回原结果，内容冲突返回 409 |
| `joinSign` | 加入并签到，同一天重复请求不重复加分 |
| `restrict`、`switches` | 限制访问传 user、active 和 reason。发言设置传 key 为 posting 或 commenting 及 enabled |
| `campaign`、`redeem` | 企划传 title、start、end、capacity、reward、threshold、goal。goal 可取 sign、post、both、support、heat。领取传企划 id。已领取的活动仅可用 id 和 disabled 切换开关 |
| `placement` | title、start、end、kind，可选 details、position、audience。类型包括 live、banner、album、highlight、recommendation。受众为 all、joined 或 supporters。传 id 和 disabled 切换开关 |
| `reserve`、`ticket` | 日程 id 和 active 预约或取消。活动 id 换发五分钟有效的新凭证，原码作废 |
| `entity`、`link` | 录入实体传 id、name、type。关联或解除传实体 id 和 active |
| `candidates`、`curate` | 导入 items 数组，每项含 reference、kind、body 和可选 title。推荐顺序传内容编号数组 items 和失效时间 until |
| `receive` | 按实体分发，传 entity、source、sourceId、user、body，回复可按圈子指定 parents。相同事件编号与内容复用原回执 |
| `rebuild`、`reconcile` | 主管传 ids 触发重算。历史校验传 rows，每项有 circle、user、signs 日期数组。默认预览，apply 为 true 时仅补缺失的成员关系和签到 |

`POST /api/uploads` 提交 `{"purpose":"image"}` 或 `{"purpose":"clip"}`。浏览器向返回的 path 上传文件时以 X-Upload-Key 传 key。授权绑定用户、文件类别，五分钟内一次有效。保留旧版已登录用户直接上传接口。活动 material 可选 none、image、video 或 audio。报名时使用本人的素材。仅提交者、活动管理者和运营可读取仅用于报名的素材。

## 运营策略与维护

- `propose` 支持 `preview: true`，只校验并返回变更清单。正常提交与最终通过时各自校验一次版本、同名、关联实体和任务。审批前的预检不预留编号。
- 变更的 data 可以提供 policy 对象，包含 exposure（0 到 100）、prefix（1 到 25）、interval（1 到 25）、start、end（生效时间范围，毫秒）、hideAdmins 和 monthlyCap（0 表示不设总上限）。时间范围仅控制兴趣排序。任务 rule 可传 minLikes 指定帖子或视频所需点赞数。
- data.programs 为替换式子社群配置数组。每项有唯一 key、name、status（draft、live、offline）、entities 编号数组及 tasks 任务编号数组。传空数组清空。已开放子社群的关联实体参与 receive 分发。
- 新增圈子资源 programs、pinned，分别返回子社群和可见置顶。ledger 支持 direction 为 credit、debit 或 all，可叠加 month 过滤。
- `rotate` 轮换自己的本地展示标识。主管可传 users 批量轮换。GET /api/identity 读取自己的标识，运营可以带 alias 反查。旧编号立即失效。本地标识不能登录或用于任何外部账户授权。
- `migrateCredits` 传 rows，每项为 circle、user、date、amount、reference。主管默认预览差异，apply 为 true 时补录缺失收入。相同来源编号的日期或金额冲突会回滚整批。
- `cleanup` 由主管传 ids 预览已过期禁言和失效任务引用，apply 为 true 时清理。保留原始操作历史。
- 错误 JSON 包含 error 和 code。已登录的业务请求还会带 trace 用于查找进程调用记录。
