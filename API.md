# Orbit HTTP 接口

服务默认在 `http://127.0.0.1:4180` 运行。除附件和分享图，响应使用 JSON。时间戳单位为毫秒，业务日期为 UTC+8 的 `YYYY-MM-DD`。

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

通过 `POST /api/actions/{命令}` 提交 JSON。除 propose、decide、retry，均需要 `circle`。写入支持 `Idempotency-Key` 请求头，按用户隔离。相同请求编号用于不同操作或请求体返回 409。幂等仅对同一 JSON 序列化顺序生效。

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
| `event` | name、start、end、capacity，可选 fields 数组、review、deadline、description、cover、venue。编辑带 id，取消传 id 和 cancel |
| `register`、`auditRegistration`、`attendance` | 均传活动 id。报名传 answers 数组，取消传 cancel。审核传 registration 和 verdict，核销传 ticket |
| `group` | mode 为 bind 时传 name 和 ref。其余模式带 id，支持 approve、reject、follow、unfollow、unbind |
| `directory` | list 为 calendar 或 goods。传 title、details 和 when 或 price（分）、available。支持 id 与 remove |
| `announce`、`read` | text 和可选 when，或传消息 id 标记已读，省略 id 标记全部 |
| `ingest`、`retry` | 手动导入传 source、sourceId、user、body。source 为 song、video、reply（加 parent）、group（加 group）。失败任务重试传任务 id |

`POST /api/login` 传 user。`POST /api/logout`、`POST /api/session/renew` 和主管执行的 `POST /api/drain` 传空对象。

`POST /api/images` 和 `POST /api/clips` 使用文件原始字节及对应 Content-Type。图片支持 PNG、JPEG、WebP，媒体支持 MP4、WebM、MP3、WAV、M4A。用返回的 id 作为 media 或 attachment。读取时在路径后追加 `/{id}`，音视频支持单段 Range 请求。

错误体为 `{"error":"原因"}`。常见状态码为 400 参数错误、401 会话失效、403 无权限、404 资源不存在、409 状态冲突、413 文件过大、415 类型错误和 416 分段范围错误。
