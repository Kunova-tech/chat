# ADR-0023：日历单独一个模块，时间存 UTC 加时区名，重复只有整个系列

- 状态：已接受
- 日期：2026-12-08

## 决定

- **单独一个 `calendar` 模块**（表 `calendar_events`、`calendar_attendees`，V29）。它要用会话的成员和名字（`ConversationAccess` 新加的
  `conversationIdsOf`、`briefs`）、账号名字（`UserDirectory`），自己对外只发 `CalendarEvents`：`Changed`（谁要刷新）和 `ReminderDue`（到点了）。
  `calendar.changed` 的 WebSocket 推送放在日历模块里直接推（`EventPusher`），不放进 realtime：会话模块已经依赖 realtime，
  realtime 再依赖日历就成环，`ModularityTests` 过不了。提醒由 notification 模块听 `ReminderDue` 发。
- **时间存 UTC（`timestamptz`），另存浏览器的 IANA 时区名**（`time_zone`）。时区名只用在两件事上：重复事件和全天事件。
  每次出现都是「当地日期 + 当地钟点」，所以柏林的「每天早 9 点」夏令时换了以后还是早 9 点（UTC 差一小时）；
  当地不存在的钟点（夏令时跳过的那小时）顺延。全天事件是时区里的 0 点到后面某天的 0 点，前端传 UTC 时刻，后端检查正好是 0 点。
- **重复只有整个系列**：`none / daily / weekdays / weekly / monthly`，没有结束日期，没有「只改这一次」。改、取消都是整个系列。
  weekdays 是事件时区里的周一到周五；monthly 是每月同一天，没有这一天的月份（31 号）跳过。一行存一个系列，
  查一段时间（最多 62 天）时在 Java 里展开（`Series`），不在库里存每一次。事件最长 14 天，所以往前多看 15 天就不会漏掉跨天的。
- **谁看得到**：组织者、被明确邀请的人（`calendar_attendees.invited`）、事件所属会话（`conversation_id`）的**现任**成员；
  别人一律 404 `event_not_found`（ADR-0010：看不到的东西当它不存在）。看得到但不是组织者去改、取消是 403 `not_organizer`；
  组织者回复自己的事件是 403。会话成员不用被邀请，第一次回复时插一行（`invited = false`），没有行就是 pending；
  离开了会话的人就看不到了（他的回复行还在，但不再算数）。建事件挂到会话上，组织者必须是那个会话的成员（否则 404）。
  被邀请的人必须是在职同事（400 `validation_failed`，`attendeeIds`: `unknown_user`）。
- **线上会议要有会话**：通话是在会话里开的（ADR-0022），`online = true` 没有 `conversationId` 回 400 `online_needs_conversation`。
  只约了几个人的话，前端先和他们开一个聊天再把它的 id 传进来。
- **改事件时名单和时区照旧**（2026-12-22）：`attendees` 里也列出没单独邀请的会话成员，用 `invited` 分开；改事件时 `attendeeIds` 只写回
  `invited` 的（前端 `invitedOf`），不然只改标题也会把他们变成正式邀请。时区一直用事件自己的，不换成改的人所在的；
  几点到几点的按改的人那边的钟点显示，全天的按事件时区的日期。时间一个都没改就把原来的时刻原样写回。PUT 要带全所有字段，拖动用 `movedInput`。
- **改时间要重新回复**：开始、结束、时区、重复规则、全天任何一项变了，所有人的回复回到 pending（Teams 也这样）。
- **提醒用 `next_reminder_at`**：每个事件存下一次要提醒的时间（为空没有了，有索引）。`ReminderJob` 每 30 秒跑一次
  （`chat.calendar.reminders.enabled=false` 关掉，测试里直接调 `CalendarService.remindDue()`）：在一个事务里
  `SELECT … WHERE next_reminder_at <= now FOR UPDATE SKIP LOCKED` 取出到点的事件，发 `ReminderDue`，再把 `next_reminder_at`
  挪到下一次（重复事件是下一次出现，一次性事件是 null）。行锁加跳过：两个后端实例同时跑，一个事件只被一边处理，不会发两遍。
  事务提交后通知模块才发。晚了超过 10 分钟的（服务停过、部署重启）只挪不发。新建和修改时按「现在」重算。
  这次已经过了提醒时间的（比如 10 分钟后开始的事件设了提前 15 分钟）这一次不补发，重复事件从下一次起提醒。
  任务的这一次已经打勾的也不发，下一次照常；到点之前取消打勾就还发。
- **提醒收件人**：组织者 + 明确邀请的人 + 会话成员，去掉回复「不参加」的；通知模块再去掉停用的账号和免打扰时间里的人
  （`QuietHours`，和消息一样），然后走浏览器推送、安卓推送和桌面版的 `notification` 事件。标题是事件标题，正文是「N 分钟后开始」，
  按收件人的语言在服务器上写，点开 `/calendar?event=<eventId>`。内容见 `docs/events.md`「日历提醒」。
- **日志不记标题和备注**（ADR-0011）：事件的标题、备注和消息一样是用户的内容，只出现在接口返回和推送里。

## 为什么不…

- **每一次重复都存一行**：没有结束日期的系列存不完，改一次要改一堆。展开一次只要几十次循环。
- **存当地时间不存 UTC**：排序、查范围、算提醒都要带时区，容易错。UTC 加时区名两头都方便。
- **提醒用每个事件一个定时器**：重启就丢，多实例会重复。一个字段加一个轮询，库里有什么就是什么，重启后接着发。
- **realtime 听 `Changed`**：成环，见上。

## 后果

- 每 30 秒一次带索引的查询，没有到点的就是空查询。
- 提醒最多晚 30 秒左右（轮询间隔）。
- 没有结束日期的重复事件永远不会结束，只能取消整个系列；以后要加「到某天为止」或「只改这一次」，要加字段和例外表，这次不做。
