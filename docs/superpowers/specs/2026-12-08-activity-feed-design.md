# 「动态」通知中心 设计

日期：2026-12-08　状态：待用户确认

## 要解决什么

现在有人 @我、回复我、给我的消息点表情、邀请我开会、把我加进团队，只能靠推送弹一下（有的根本不推），
错过了就找不回来。像 Teams 的「动态」：一个地方列出「和我有关的事」，带未读数，点一条直接跳过去。

## 列哪些事

| 种类 | 什么时候产生 | 一行怎么写（例） |
| --- | --- | --- |
| mention | 消息里 @我；频道里 @所有人 也算 | 王芳 在「#常规」里 @了你 ＋ 消息开头 |
| reply | 有人回复（引用）我的消息 | 王芳 回复了你 ＋ 回复的内容开头 |
| reaction | 有人给我的消息点表情（同一条消息同一人只留最新一条） | 王芳 对你的消息点了 👍 ＋ 我那条消息开头 |
| calendar_invite | 我被加进一个日历事件的参加人（改时间、取消不算，先不做） | 王芳 邀请你参加「周会」 12月9日 10:00 |
| team_added | 管理员把我加进团队（建团队时一起加的也算） | 你被加进了团队「研发部」 |

不列：普通的新消息（聊天列表已经有）、自己做的事、未接来电（聊天里已有通话记录）。
会话通知设成「关闭」的，那里的 @ 和回复照样进动态（Teams 也是这样）；只有推送受通知设置和免打扰管。

## 后端

- 新模块 `activity`（`backend/src/main/java/app/chat/activity/`），只听事件，不被别的模块依赖。
- 表 `activity_items`（新 Flyway 脚本，编号到时取当时最大的 +1）：
  `id, user_id, kind, actor_id, conversation_id, team_id, message_id, emoji, event_id, created_at, read_at`。
  不存消息正文：列表接口按 message_id 现查（经 conversation 模块对外的一个只读接口），
  所以消息改了显示新的，撤回了显示「这条消息已撤回」；我已经不在那个会话/团队里的条目不返回（不是成员 = 看不到）。
  日历事件标题同理现查，事件删了就不显示这条。
- 需要补的事件（都在发出方模块根包里，events.md 同步写）：
  - `MessagePosted` 加 `replyToSenderId`（回复的是谁的消息，没回复为 null）；
  - 新 `MessageEvents.ReactionAdded(messageId, conversationId, teamId, authorId, reactorId, emoji)`；
  - 新 `CalendarEvents.Invited(eventId, organizerId, userIds)`（只含这次新加进来的人）；
  - 团队用现有的 `TeamEvents.MemberJoined`。
- 读到了自动算已读：听 `ConversationRead`，那个会话里 seq ≤ 读到位置的 mention / reply 标成已读（在聊天里看过了就不再算未读）。
- 保留 30 天，每天清一次；每人最多留最新 500 条。
- 接口（openapi 同步）：
  - `GET /api/activity?before=<游标>&filter=all|unread|mentions` 一页 30 条；
  - `GET /api/activity/unread-count`；
  - `POST /api/activity/{id}/read`、`POST /api/activity/read-all`。
- 推送：WebSocket `activity.created`（新的一条）和 `activity.read`（别的设备读了），各设备的列表和未读数跟着变。
  这次不新增浏览器/手机推送（@ 本来就有推送；表情、邀请要不要推以后再说）。

## 前端

- 电脑：左边竖栏最上面加「动态」（铃铛图标，带未读数），在「聊天」上面，和 Teams 一样。
  路由 `/activity`：左边栏是动态列表，右边是点开的那条所在的聊天/频道（跳到那条消息闪一下，用现有的 `?m=&seq=`）；
  日历邀请点开去 `/calendar` 并打开那个事件；团队的去 `/t/:teamId`。
- 手机：底栏变成「动态 / 聊天 / 团队 / 日历 / 更多」五个；动态是一整页列表，点一条进对应页面，返回回到动态。
- 列表一行：对方头像（右下角一个小图标表示种类：@、回复箭头、表情本身、日历、团队），一句话，消息开头一行，右边时间（规则同聊天列表），未读的有主题色小圆点、字加粗。
  顶上「全部 / 未读 / @我」三个筛选，右边 ⋯ 里「全部标为已读」。没有动态时中间写「和你有关的事会出现在这里」。
- 点一条就标为已读；打开动态页本身不清零。
- 桌面版托盘角标、网页标题里的未读数：先不把动态算进去（只算聊天未读，免得重复计数）。
- 文案 zh / en 都加；样式放 `styles/chat.css`（列表）和 `styles/mobile.css`（底栏五项）。

## 测试

- 后端：每种事件产生条目、自己不给自己产生、不是成员看不到、撤回显示、读到位置后自动已读、清理任务。
- 前端 vitest：列表渲染、筛选、点了标已读、WebSocket 来新条目时未读数加一。
- e2e：A 在频道里 @B → B 的竖栏动态有 1 → 点开跳到那条消息 → 未读数归零；手机宽度底栏五项不挤。截图自己看一遍。

## 先不做

动态推送、按种类关掉某类动态、「关注某个频道」、改期/取消会议的动态、桌面角标计入动态。
