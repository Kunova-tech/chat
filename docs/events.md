# WebSocket 推送事件

客户端连接 `/ws`（STOMP over WebSocket，用登录 Cookie 认证；握手只接受同源的 Origin），
订阅 `/user/queue/events`。客户端不能订阅别的地址，写操作一律走 HTTP（ADR-0003）。唯一的例外是报「这个连接有没有人在用」：
`SEND /app/presence`，正文 `{ "away": true, "seq": 7 }`（按当前连接记；新连接默认在用，连上后客户端再报一次自己的状态；
格式不对的直接丢掉）。`seq` 是客户端每次上报加一的序号（非负整数，可以不带）：服务器不保证同一条连接的帧按顺序处理，
比这条连接已收到的 `seq` 小或相等的上报当作晚到的旧消息丢掉。往别的地址 SEND 一律拒绝。
每个事件都是同一个外壳：

```json
{
  "type": "message.created",
  "conversationId": "4f0c…",
  "seq": 42,
  "occurredAt": "2026-12-03T10:15:00Z",
  "data": { }
}
```

规则：

- 先写数据库，事务提交后再推送。推送可能丢，客户端靠 `seq` 发现缺口后自己用
  `GET /api/conversations/{id}/messages?after={seq}` 补拉。
- 每次 WebSocket 重新连上，客户端都重新拉会话列表，并补拉打开着的会话。
- 会改变消息列表的事件（新消息、回复、编辑、撤回、表情）都带 `seq`，都从会话的同一个计数器取号。
  消息的 `seq` 是它创建时的号，永远不变；`updatedSeq` 是它最后一次变化的号。
- 客户端给每个打开过的会话记一个「已同步到第几号」（`syncSeq`）：收到 `seq = syncSeq + 1` 的事件就往前走一格；
  `seq` 更大说明中间漏了，用 `after=syncSeq` 补拉。补拉按 `updatedSeq` 返回所有变过的消息（包括离线期间被编辑、
  撤回、加表情的旧消息），响应里的 `syncSeq` 就是新的位置。号不比已同步的大的事件按已同步处理。
- 账号被停用时，服务器先删掉这个人所有的登录会话，
  再关掉他开着的 WebSocket（关闭码 1008 policy violation）。会话已经没了，重连的握手和 HTTP 请求都是 401。他的浏览器推送订阅也一起删掉，停用了的账号不再收到任何推送。
  就算删会话失败，每个请求（包括握手）也会查账号还能不能用（停用、没设过密码、所在的公司停用了都算不能用），不能用的会话当场作废、回 401。
  网页收到 401（或者断线后发现自己已经没登录）就回登录页，并记住原来的地址。
- 新增事件类型先在这里登记再写代码。

| type | 什么时候发 | 发给谁 | conversationId / seq | data |
| --- | --- | --- | --- | --- |
| `message.created` | 新消息（包括引用回复，带 `replyTo` 预览）；转发来的消息带 `forwardedFrom`（`{ senderId, conversationId }`，显示「转发自」）；贴纸消息带 `sticker`（`body` 为空，通知文字是「贴纸 😂」）；圆形视频消息的附件带 `round: true`（`videoMs` 是时长，`body` 一般为空，通知文字是「📹 视频消息 0:12」） | 会话所有成员（包括发送人的其他设备） | 有 / 有 | 完整的 Message（同 openapi）。系统消息（小群改名 `renamed`，频道改名 `channel_renamed`、改说明 `topic_changed`、开关公告模式 `post_policy_changed`，有人加入 / 离开团队时默认频道里的 `member_joined` / `member_left`，带 `systemEvent.userId`，`senderId` 就是那个成员；建团队时一起加的人不写；置顶 `message_pinned` / 取消置顶 `message_unpinned`，带 `systemEvent.messageId`，`senderId` 是操作的人；小群里有人拉人进来 `group_members_added`，带 `systemEvent.userIds`（被拉进来的人），`senderId` 是拉人的人，
推给包括新人在内的现在群里所有人；有人退出小群 `group_member_left`，`senderId` 是退出的人，推给剩下的人；
小群里被移出 `group_member_removed`、成了群主 `group_owner_changed`、设为 / 取消管理员 `group_admin_added` / `group_admin_removed`，带 `systemEvent.userId`（被操作的人），`senderId` 是操作的人；
锁定 / 解锁 `group_locked` / `group_unlocked`；日历里建了关联这个会话的事件 `meeting_scheduled`，带 `systemEvent.meeting`（事件 id、标题、时间），`senderId` 是组织者，聊天里显示成会议卡片；有人往频道文件库传了新文件或新版本 `file_updated`，带 `systemEvent.file`（文件 id、名字、第几版、说明），`senderId` 是传的人，频道关了「文件更新提醒」就没有，ADR-0029）也走这个事件：`systemEvent` 不为空、`body` 为空、`senderId` 是改的人；系统消息不触发 `notification` 和浏览器推送 |
| `message.updated` | 编辑、撤回、表情增减；同一个人接着传文件，合进上一条 `file_updated`（`systemEvent.file` 的 `changes` / `files` 加一，ADR-0029） | 会话所有成员 | 有 / 有 | 完整的 Message（最新状态） |
| `read.updated` | 自己在某台设备上读到某处，或者把一条消息「标为未读」（读到的位置退回那条消息之前，`POST /api/conversations/{id}/unread`）  | 自己的所有设备 | 有 / 无 | `{ "lastReadSeq": 42 }` |
| `messages.hidden` | 自己只对自己删掉了几条消息（`POST /api/messages/hide`，都删过了不发）。别人收不到，消息本身不变。删除不占会话的号：断线漏了的，补拉（`after=`）的 `hiddenIds` 会带回来 | 自己的所有设备 | 有 / 无 | `{ "messageIds": ["…"] }`，从列表里拿掉；以后推来这几条的 `message.updated`（别人点表情、编辑）也不收 |
| `conversation.cleared` | 自己清空了私聊或小群的聊天记录（`POST /api/conversations/{id}/clear`，位置没变不发）。读到的位置跟着推上去，另有一条 `read.updated` | 自己的所有设备 | 有 / 无 | `{ "clearedSeq": 42 }`：号不超过它的消息都拿掉，之后推来的也不收；补拉、拉消息的结果里也带 `clearedSeq` |
| `read.receipt` | 私聊、小群、频道或话题里有人读到了新位置（`POST /api/conversations/{id}/read` 让 `last_read_seq` 变大才发；标为未读往回退、发消息时自己读到自己那条都不发）。读的人关了已读回执也不发 | 会话里其他在职、开着已读回执的成员（读的人自己的设备收 `read.updated`） | 有 / 无 | `{ "userId": "…", "lastReadSeq": 42 }`；`conversationId` 在事件外层 |
| `typing` | 会话里有人开始或停止打字（`POST /api/conversations/{id}/typing`）：打字时客户端每 3 秒左右报一次，服务器同一个人同一个会话 2 秒内只推一次；清空输入框、发出去以后报一次停了。不存库，不带打的内容，不记日志 | 会话里其他在职的成员（打字的人自己的设备不收） | 无 / 无 | `{ "userId": "…", "typing": true }`；`conversationId` 在事件外层。客户端 6 秒没再收到就收起，收到这个人的 `message.created` 也收起 |
| `conversation.added` | 被加进一个会话（新私聊、被拉进频道或小群、新加入团队的默认频道，第一次打开「我的笔记」 `POST /api/chats/self` 时自己的各个设备也收到）；频道里开了新话题（频道所有成员），被拉进频道时频道下面的每个话题也各发一条 | 被加入的人 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `conversation.updated` | 自己在某台设备上置顶、取消置顶、调整置顶顺序、改了这个会话的通知级别 | 自己的所有设备 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `chats.order` | 自己在某台设备上给「最近」排了顺序（`PUT /api/chats/recent-order`），或者回到按时间排（`DELETE`，本来就没排过不发） | 自己的所有设备 | 无 / 无 | `{ "ids": [...] }`：「最近」现在从上到下的手动顺序，照这个把 `recentPosition` 编成 1..n、别的清空、列表里的取消置顶；空数组就是回到按时间排。`conversationId` 为 null |
| `channels.order` | 自己在某台设备上给一个团队的「频道」排了顺序（`PUT /api/teams/{teamId}/channel-order`），或者回到默认顺序（`DELETE`，本来就没排过不发） | 自己的所有设备 | 无 / 无 | `{ "teamId": "…", "ids": [...] }`：这个团队的「频道」现在从上到下的手动顺序，照这个把这个团队列表里的 `recentPosition` 编成 1..n、别的清空、列表里的取消置顶；空数组就是回到默认顺序。`conversationId` 为 null |
| `topics.order` | 自己在某台设备上给一个频道的话题排了顺序（`PUT /api/conversations/{channelId}/topic-order`） | 自己的所有设备 | 无 / 无 | `{ "channelId": "…", "ids": [...] }`：这个频道的话题现在从上到下的手动顺序，照这个把这个频道话题的 `recentPosition` 编成 1..n、别的清空。`conversationId` 为 null |
| `teams.order` | 自己在某台设备上给团队排了顺序（`PUT /api/teams/order`） | 自己的所有设备 | 无 / 无 | `{ "ids": [...] }`：团队现在从上到下的顺序，照这个排团队列表，不在里面的按原来的先后排在后面。`conversationId` 为 null |
| `conversation.removed` | 自己在某台设备上「删除聊天」（`POST /api/conversations/{id}/remove`，只发给自己，之后有新消息会话会重新出现在 `GET /api/chats` 里）、离开会话、被移出私密频道或小群、被移出团队（团队的所有频道，含私密频道）、频道被删除、团队被删除（每个频道）、小群被群主解散；退出、被移出频道时频道下面的话题一起，频道或话题被删时话题也各发一条 | 离开或被移出的人；频道或团队被删、小群解散时是所有成员 | 有 / 无 | `{}` |
| `team.updated` | 有人进了团队（管理员加的，或者被拉进团队的某个频道）、团队改了名或换了图标、某人在团队里的角色变了（负责人或成员） | 有人进团队、改名、换图标时是团队的所有成员（含刚进来的人）；角色变化时是那个人 | 无 / 无 | `{ "teamId": "…" }`，前端据此重新拉团队列表（左栏出现新团队、新名字、「新建频道」按钮）和这个团队的成员名单 |
| `team.removed` | 被管理员移出团队，或团队被管理员删除 | 被移出的人；团队被删时是团队的所有成员 | 无 / 无 | `{ "teamId": "…" }`，前端据此刷新团队列表，正在看这个团队的人跳回「聊天」 |
| `conversation.members` | 会话成员变化 | 会话剩下的所有成员 | 有 / 无 | `{ "memberIds": [...] }` |
| `conversation.group` | 小群换了群主（转让、群主退群自动转让）、设或取消了管理员、被移出的人是管理员、锁定或解锁 | 小群现在的所有成员 | 有 / 无 | `{ "ownerId": "…", "adminIds": [...], "managePolicy": "everyone" \| "admins" }`；群里没人了 `ownerId` 是 null |
| `conversation.renamed` | 小群改名或清除名字（名字没变不发）。紧接着还有一条 `message.created`（系统消息） | 会话所有成员（包括改名的人的其他设备） | 有 / 无 | `{ "name": "项目组" }`，清除时 `name` 是 `null` |
| `conversation.icon` | 小群、频道、话题的图片图标换了或删了（`PUT` / `DELETE /api/chats/{id}/icon`，频道和话题也可以 `/api/conversations/{id}/icon`；本来就没有图标时删不发）。不留系统消息 | 会话所有成员（包括换的人的其他设备） | 有 / 无 | `{ "iconUrl": "/api/chats/{id}/icon/{版本}" }`，删掉时 `iconUrl` 是 `null` |
| `conversation.changed` | 负责人改了频道的名字、说明、公告模式或谁能开话题，或者换了频道的表情图标，或者改了话题的名字、图标、关闭 / 重新打开（`PATCH /api/conversations/{id}`，都没变不发），或者频道主转让了（`PUT /api/conversations/{id}/owner`，不留系统消息）。之前改名、说明、公告模式、关闭先有一条 `message.created`（系统消息） | 频道（话题）所有成员（包括改的人的其他设备） | 有 / 无 | `{ "name": "公告栏", "topic": "…", "postPolicy": "leaders", "topicIcon": null, "closed": false, "topicPolicy": "everyone", "createdBy": "…" }`，改完之后的全部几项；没有说明时 `topic` 是 `null`；`createdBy` 是现在的频道主（转让后是新的那位，客户端据此决定谁能「管理频道」）。频道改了名，客户端把它下面话题的 `parentName` 一起改 |
| `conversation.pins` | 会话的置顶消息变了：有人置顶或取消置顶（`PUT` / `DELETE /api/messages/{id}/pin`，状态没变不发；之前先有一条 `message.created` 系统消息 `message_pinned` / `message_unpinned`），或者置顶的消息被撤回（自动取消，不写系统消息，在 `message.updated` 之后发），或者置顶的消息被编辑（开头文字变了，在 `message.updated` 之后发） | 会话所有成员（包括操作的人的其他设备） | 有 / 无 | `{ "pinnedMessages": [{ "messageId", "seq", "senderId", "excerpt", "createdAt", "pinnedBy" }] }`，现在的全部置顶（最多 3 条，最新置顶的在前），空数组就是都没了；`excerpt` 是消息开头最多 100 字（没有文字用第一个附件的文件名） |
| `presence.changed` | 有人的状态变了（变了才发；晚约 1 秒发，这期间来回变的合并成一条、推的是那时最新的状态，变回原样就不发）：有一个连接在用是 `online`，连接全都报了离开是 `away`，一个连接都没有是 `offline` | 同公司在线的在职同事（不含他自己；别的公司的人收不到） | 无 / 无 | `{ "userId": "…", "online": true, "status": "away" }`，`online` 就是 `status` 不是 `offline`（离开也算在线，旧页面只看 `online`） |
| `user.updated` | 改名、换头像或改资料卡时发：管理员改了某人的名字（名字自己不能改）或部门、电话，或者在「部门」页改了他所在部门的名字，有人换了、删了头像照片（自己删或管理员删），或者自己改了电话 | 同公司在线的在职同事（不含他自己；别的公司的人收不到） | 无 / 无 | `{ "userId": "…", "displayName": "…", "avatarUrl": "/api/users/{userId}/avatar/{版本}", "department": { "id": "…", "nameZh": "财务部", "nameEn": "Finance" }, "phone": "…" }`，没有照片时 `avatarUrl` 是 `null`；资料卡两项没填时是 `null`（部门的中英文名没填的那个也是 `null`），账号已停用时 `phone` 是 `null` |
| `notification` | 有一条该提醒你的新消息（规则同下面的「浏览器推送」：会话通知级别、频道只看 @、免打扰） | 要提醒的那个人的所有设备 | 有 / 无 | 同浏览器推送的内容，另加 `"mention": true/false` 和 `"noticeId"`（越来越大的号，断线后补拉用，见下面「桌面版用 `notification` 事件」） |
| `me.updated` | 自己在某台设备上改了语言、深浅色或电话，换了或删了头像照片，或者管理员改了自己的名字、部门、电话（含改了自己所在部门的名字），删了自己的照片 | 自己的所有设备 | 无 / 无 | `{ "displayName": "…", "locale": "zh-CN", "theme": "dark", "avatarUrl": "…", "department": { "id": "…", "nameZh": "…", "nameEn": "…" }, "phone": "…" }`，没有照片时 `avatarUrl` 是 `null`，资料卡两项没填时是 `null` |

| `call.ringing` | 私聊、小群里有人发起通话（频道开会不发） | 除主叫外的成员（停用的账号不发）的所有设备 | 有 / 无 | `{ "callId": "…", "kind": "voice", "callerId": "…", "quiet": false }`；`quiet`：被叫在免打扰（或专注时间里选了不推送），来电窗口照样弹、不响铃 |
| `call.updated` | 通话开始、有人进来或离开（还没结束） | 会话所有成员 | 有 / 无 | ActiveCall（同 openapi）：`callId`、`conversationId`、`kind`、`startedBy`、`startedAt`、`participantIds`（现在在里面的人） |
| `call.stopRinging` | 某些人不用再响了 | 那些人的所有设备 | 有 / 无 | `{ "callId": "…", "reason": "elsewhere" }`，reason 见下 |
| `call.ended` | 通话结束（私聊接通后一方离开就结束，小群、会议是最后一个人离开） | 会话所有成员 | 有 / 无 | `{ "callId": "…" }` |
| `calendar.changed` | 日历事件建了、改了、取消了，或者有人回复了参加 / 不参加（提交后才发） | 事件牵涉的人：组织者、明确邀请的人、会话成员（改的时候还包括被去掉的人和换会话前的成员）；回复时频道只告诉组织者、被邀请的人和回复的人，聊天、小群告诉所有成员 | 无 / 无 | `{ "eventId": "…" }`：只说哪个事件变了，前端重新拉当前看的那段（`GET /api/calendar/events`）；取消了的事件拉回来就没有了 |
| `activity.created` | 有一条新的动态：有人 @ 我（频道里 @所有人也算）、回复我的消息、给我的消息点了表情、邀请我参加日历事件、把我加进团队、在网盘里把文件分享给我（勾了「通知他们」，提交后才发；自己做的事不记、不推） | 那条动态的主人（所有设备） | 无 / 无 | ActivityItem（同 openapi，和 `GET /api/activity` 列表里的一项一样）。同一个人对同一条消息换了表情时，id 不变、`emoji` 和时间是新的、`read` 回到 false |
| `activity.read` | 动态被读了：自己在某台设备上点了一条或「全部标为已读」，或者在聊天里读到了那条 @ / 回复所在的位置（自动已读） | 自己的所有设备 | 无 / 无 | `{ "ids": ["…"], "unreadCount": 3 }` 或 `{ "all": true, "unreadCount": 0 }`：`unreadCount` 是服务器按现在看得到的条目算的未读数，客户端直接换上 |
| `activity.removed` | 自己只对自己删了消息、清空了聊天记录，和那些消息有关的动态（@、回复、表情）删掉了；或者别人取消了给我的消息点的表情，那条「回应」删掉了 | 自己的所有设备 | 无 / 无 | `{ "ids": ["…"], "unreadCount": 3 }`：从列表里拿掉这几条，未读数直接换上 |
| `stickers.changed` | 我的收藏变了（加了、收藏了一张、排了顺序、删了几张）；公司贴纸包建了、改名、发布 / 改回草稿、换了谁能用、加删贴纸、排了顺序、删了；公司包的顺序变了；我在别的设备上隐藏 / 显示了一个公司包；我被设成或取消了贴纸编辑 | 收藏、隐藏：自己的所有设备；公司包：本公司所有人（谁能用变了，没选上的人也要知道包没了）；贴纸编辑：被设的那个人 | 无 / 无 | `{ "packId": "…" }`，公司包的顺序、贴纸编辑变了时 `packId` 是 `null`。只说变了，前端重新拉面板（`GET /api/stickers`） |

表情回应不单独发事件：表情变了，消息的 `reactions` 跟着变，发 `message.updated`。

### 通话（call.*）

通话事件不占会话的号（`seq` 为空），丢了也不用补拉：打开会话、重连后用 `GET /api/conversations/{id}/calls/active` 拿现状。
规则见 ADR-0022。

- 响铃按人算，不按设备：一个人的所有设备一起响，在任何一台上接或拒，其他设备都收到 `call.stopRinging`。
- `call.stopRinging` 的 `reason`：
  - `elsewhere`：自己在某台设备上接了（收到的那台如果就是接的那台，忽略）。
  - `declined`：自己在某台设备上拒了。
  - `timeout`：响了 30 秒没接（记为未接）。
  - `cancelled`：主叫在没人接通前挂了，或者通话因为别的原因结束了而他还在响。
  - `answered`：保留，现在不发。
- 结束的通话先推 `call.ended`，紧接着会话里多一条通话记录，照常发 `message.created`（见下）。

Message 里的 `call` 是通话记录（格式同 openapi 的 CallInfo：`callId`、`kind`、`callerId`、`answered`、`endReason`、
`durationSeconds`、`participantCount`），普通消息为 `null`。通话记录以主叫的名义发出，`body` 为空，不能编辑、撤回、加表情，不进搜索；
只有「没接通的私聊、小群通话」对没接到的人算未读、发推送（推送正文是「未接来电」），别的通话记录谁都不算未读（ADR-0022）。

Message 里的 `attachments` 是这条消息的文件和图片（格式同 openapi 的 Attachment）。附件发出后不能改，
撤回消息时 `attachments` 变成空数组。文件内容不走 WebSocket，前端用 `/api/files/{id}` 下载。

## 浏览器推送（Web Push）

页面关着时，@ 通知走浏览器厂商的推送服务，不走 WebSocket（ADR-0016）。服务器发给 service worker
（`frontend/public/push-sw.js`）的内容是加密的 JSON：

```json
{
  "title": "张伟 · #综合",
  "body": "@李娜 下午三点开会",
  "url": "/t/{teamId}/c/{conversationId}",
  "tag": "{conversationId}",
  "conversationId": "…",
  "messageId": "…",
  "senderId": "…",
  "senderAvatarUrl": "/api/users/{senderId}/avatar/{版本}",
  "sound": "chime"
}
```

- `url`：频道是 `/t/{teamId}/c/{conversationId}`；私聊和小群不属于团队，是 `/chat/c/{conversationId}`。
- `title`：发送人，频道加「 · #频道名」，小群加「 · 群名」，私聊只有名字。
- `body`：正文前 140 个字（空白合并成一个空格）；只有文件时是「📎 N 个文件」（按收件人的语言）。
- 同一个会话的通知用同一个 `tag`，新的替换旧的，不会堆一排。
- `senderId`、`senderAvatarUrl`：发消息的人和他的头像照片地址（桌面版拿来当通知图标）；他没有照片时 `senderAvatarUrl` 是 `null`。
- `sound`：收件人在「设置 → 通知 → 声音」里选的消息提示音（`chime` / `drop` / `tap` / `off`）。`off` 时 service worker 发静音通知，
  安卓用不响的渠道；网页和桌面版收到 `notification` 事件时放这个声音（谁来响见 `frontend/src/notifications/messageSound.ts`）。
- 什么时候发：
  - 会话通知级别是「不通知」：不发。
  - 频道：只有 @我 或 @频道 才发。
  - 私聊、小群：「所有消息」每条都发，「仅 @我」只在 @我 时发。
  - 免打扰里一律不发：每天的时段，或者选了的「全天」日子（两个开关互不相干，按收件人设置的时区算）。发送人自己不收。
- 有一个正在看的窗口（获得焦点且可见）时，service worker 不弹通知，页面里已经能看到了；测试推送例外。
  苹果的推送（iPhone、iPad、Mac 的 Safari）规定每条推送都要弹通知，不弹几次后会悄悄取消订阅：那里弹一条不出声的再马上收起。
- 页面打开时，允许过通知但订阅没了（被 Safari 取消了）就重新订阅；还在就再报给服务器一次。
- 点通知：已经开着的窗口跳到那个会话，没有就新开一个。

#### 来电

私聊、小群里有人打来时，也给被叫的浏览器推送订阅发一条（主要给 iPhone 主屏幕上的网页版：App 关着、锁屏时也知道有人打来）。
和安卓原生推送同一时间发，不受免打扰影响，但免打扰（或专注时间）里、或者来电铃声选了「关」的人 `sound` 是 `off`（静音通知）：

```json
{
  "type": "call",
  "title": "张伟 来电",
  "body": "多媒体部 · 语音通话",
  "url": "/chat/c/{conversationId}",
  "tag": "{conversationId}",
  "conversationId": "…",
  "callId": "…",
  "senderId": "{主叫 id}",
  "senderAvatarUrl": "/api/users/{senderId}/avatar/{版本}",
  "sound": "default"
}
```

- `title`、`body` 按被叫的界面语言写（英文是「张伟 is calling」「Multimedia · Voice call」）；主叫没有部门时 `body` 只有「语音通话」/「视频通话」。
- 高优先级，Topic 是去掉横线的 `callId`。service worker 弹的通知一直留着（`requireInteraction`），有一个正在看的窗口时不弹（页面里有来电界面）。
- 浏览器推送收不回来，不发取消：`tag` 是会话 id，没接时随后的「未接来电」消息推送换掉它；页面打开后（可见时）收起所有「来电」通知。
- 点开后页面连上 WebSocket 时调 `GET /api/calls/ringing`，电话还在响就弹来电界面（`callStore.catchUpRinging`）。
- iPhone 的网页推送没有「接听 / 拒绝」按钮，也不会一直响铃（只响一下通知声）；真正的系统来电界面要等原生 iPhone App（ADR-0031 第三期）。


### 原生推送（安卓）

安卓 App 不用浏览器推送，用谷歌 FCM 或华为推送（App 启动时看手机有哪家，登记到 `POST /api/notifications/devices`）。
发给谁、什么时候发和浏览器推送一样，只算一次。推送的 `data` 全是字符串，有两种：

- 新消息 `type=message`：上面浏览器推送的全部字段（值转成字符串，`mention` 是 `"true"` / `"false"`，空值不放）。
  同一个会话的旧推送被新的替换（FCM 的 collapse_key / 华为的同类字段 = `conversationId`）。私聊和 @我 是高优先级。
  App 在前台时外壳不弹（WebSocket 已经在更新页面）。
- 已读 `type=read`：`conversationId`、`seq`（读到的位置）。在任何设备上把一个会话读到更后面时发给这个人的安卓设备，
  外壳不弹，清掉那个会话的通知。低优先级，到不了就算了。
- 来电 `type=call`：`callId`、`conversationId` 必填（缺了不弹），`kind`（`voice` / `video`），`callerName`（超过 80 字截断）、
  `callerAvatarUrl`（没有照片时不放）、`callerId`（没有照片时外壳按它给名字头一个字配色）、
  `callerDepartmentZh` / `callerDepartmentEn`（主叫的部门，没有的不放；外壳按手机语言挑，缺的用另一个顶上，显示在名字下面）、
  `url`（点开后去的站内路径，私聊和小群是 `/chat/c/{conversationId}`）。后端在私聊、小群发起通话时发给被叫（频道会议不响铃，不发），
  照样发、不受免打扰影响（ADR-0022），但被叫在免打扰（或专注时间）里、或者把来电铃声关了时带 `silent=true`，
  外壳（0.8.0 起）用不响、不震动的渠道，来电界面照样弹。高优先级、collapseKey=`call-{callId}`（FCM `android.priority=HIGH`，华为透传消息 `urgency=HIGH`）。
  App 在后台或没开时外壳弹系统来电界面（锁屏时亮屏全屏显示），30 秒没接自己消失；App 在前台时不弹，网页收到 `call.ringing` 自己响铃。
  点「接听」打开 App，跳到 `url`，网页收到外壳的 `call` 事件 `{ action: 'accept', callId, conversationId }`，
  调 `callStore.accept(callId)`（`call.ringing` 先到后到都只 join 一次）。点「拒绝」不打开 App，外壳自己用 WebView 的 Cookie
  和 `X-XSRF-TOKEN`（没有 XSRF-TOKEN Cookie 时先 `GET /api/auth/csrf`）调 `POST /api/calls/{callId}/decline`；
  App 开着时网页还会收到 `action: 'decline'`，只停止响铃、不再调接口。
  开发版 App 的个人资料页有「模拟来电」按钮（`debugIncomingCall`，callId 以 `debug-` 开头），不经过后端，接听、拒绝都不调接口。
- 取消来电 `type=call_cancel`：`callId` 必填。被叫不用再响了（接了、拒了、超时、主叫取消、
  在别的设备上处理了，对应通话模块的 `RingingStopped` 事件）时发给他的安卓设备，高优先级，collapseKey=`call-{callId}`
  （替换还没送达的来电）；外壳收起这个 callId 的来电界面，已经收起的忽略。

推送服务说 token 没了（FCM 的 UNREGISTERED）时删掉这台设备。日志只记状态码，不记 token 和内容（ADR-0011）。
来电 `type=call` 里也有 `callSound`（见下面 iPhone 一节），安卓外壳不看它。

### 原生推送（iPhone）

iPhone App（ADR-0031）走苹果的 APNs，每台 iPhone 在 `POST /api/notifications/devices` 登记**两个** token（十六进制字符串）：

- `provider: "apns"`：普通推送 token，收新消息（含日历提醒、测试通知）、已读、取消来电；
- `provider: "apns_voip"`：PushKit 给的 VoIP token，**只收来电**。iOS 规定每条 VoIP 推送都要马上报给 CallKit 一个来电，
  不报的话会杀掉 App、以后不再送，所以后端绝不往这个 token 发别的（没联系苹果就跳过）。

登记时可带 `sandbox: true`：开发版 App（Xcode 直接装的）的 token 只认苹果的测试服务器 `api.sandbox.push.apple.com`；
TestFlight 版不带（默认 false），发到 `api.push.apple.com`。发给谁、什么时候发和安卓一样，规则只在一处。
推送里自定义的字段都放在最外层、**值全是字符串**（和安卓的 `data` 一样，`mention` 是 `"true"` / `"false"`，空值不放）。

- 新消息 `type=message`（`apns-push-type: alert`）：由 iOS 直接弹通知，App 被划掉也能弹。标题、正文就是浏览器推送算好的 `title`、`body`，
  放进 `aps.alert`；别的字段（`url`、`conversationId`、`messageId`、`mention`、`senderId`、`senderAvatarUrl`、`tag`、`sound`）原样放在最外层，
  点开时外壳跳到 `url`。`aps.thread-id` 和 `apns-collapse-id` 是会话 id（同一个会话叠成一组）。
  提示音选了 `off` 时不带 `aps.sound`（不响），否则 `"default"`。私聊和 @我 是 `interruption-level: time-sensitive`（专注模式下也弹）、
  `apns-priority: 10`；别的 `apns-priority: 5`、不带 `interruption-level`。

  ```json
  {
    "aps": {
      "alert": { "title": "张伟", "body": "在吗" },
      "thread-id": "{conversationId}",
      "sound": "default",
      "interruption-level": "time-sensitive"
    },
    "type": "message",
    "url": "/chat/c/{conversationId}",
    "tag": "{conversationId}",
    "conversationId": "{conversationId}",
    "messageId": "…",
    "mention": "false",
    "senderId": "…",
    "senderAvatarUrl": "/api/users/{senderId}/avatar/{版本}",
    "sound": "chime"
  }
  ```

  日历提醒也走这里（`type=message`，没有 `conversationId`，有 `eventId`、`startsAt`，`thread-id` 和 `apns-collapse-id` 是 `calendar-{eventId}`，
  一律 `time-sensitive`）；测试通知的 `url` 是 `/profile`，`thread-id` 是 `test`。
- 已读 `type=read`（`apns-push-type: background`，`apns-priority: 5`）：静默推送，iOS 在后台叫醒 App，外壳清掉那个会话的通知。
  iOS 会限流、可能晚到或不到，到不了就算了。

  ```json
  { "aps": { "content-available": 1 }, "type": "read", "conversationId": "…", "seq": "42" }
  ```

- 来电 `type=call`（发给 `apns_voip`，`apns-push-type: voip`，`apns-topic` 是 Bundle ID 加 `.voip`，`apns-priority: 10`，
  `apns-expiration: 0`：到不了就算了，免得过一会儿响一个早就挂了的电话，`apns-collapse-id: call-{callId}`）。没有 `aps`，
  字段和安卓的 `type=call` 完全一样，外加 `callSound`：被叫在「设置 → 通知 → 声音」里选的来电铃声（`classic` / `soft` / `bright` / `off`），
  外壳挑对应的铃声文件给 CallKit。免打扰（或专注时间）里、或者铃声选了「关」时照样发，带 `silent: "true"`（`callSound` 照实写，可能不是 `off`），
  外壳照样报给 CallKit（iOS 要求），但不响铃。

  ```json
  {
    "type": "call",
    "callId": "…",
    "conversationId": "…",
    "kind": "voice",
    "callerName": "张伟",
    "callerId": "…",
    "callerAvatarUrl": "/api/users/{callerId}/avatar/{版本}",
    "callerDepartmentZh": "多媒体部",
    "callerDepartmentEn": "Multimedia",
    "url": "/chat/c/{conversationId}",
    "callSound": "classic",
    "silent": "true"
  }
  ```

  `callerAvatarUrl`、`callerDepartmentZh`、`callerDepartmentEn` 没有时不放；`silent` 只在不该响时放。
- 取消来电 `type=call_cancel`（发给 `apns`，静默推送，同「已读」）：外壳结束 CallKit 里这个 callId 的来电，已经结束的忽略。
  静默推送可能晚到，外壳不能只靠它（App 被叫醒后网页的 WebSocket 也会收到 `call.*` 事件）。

  ```json
  { "aps": { "content-available": 1 }, "type": "call_cancel", "callId": "…" }
  ```

苹果回 410（或原因是 `Unregistered`）时删掉这台设备；`BadDeviceToken` 等别的错误只算失败、日志记状态码和原因
（多半是 `sandbox` 标错了，照 ADR-0021「格式错了不删」）。没配 APNs 钥匙时不发（docs/runbook.md「iPhone App 的推送」）。
日志不记 token 和内容（ADR-0011）。

### 日历提醒

日历事件到点前（`reminderMinutes`）按浏览器推送、安卓推送和桌面版 `notification` 事件三条路发出，规则和新消息一样：免打扰时间里不发，
停用的账号不发，回复了「不参加」的人不发（ADR-0023）。内容（浏览器推送是加密的 JSON，安卓的 data 全是字符串并加 `type=message`，
桌面版 `notification` 事件的 `data`，`conversationId` 为空）：

```json
{
  "title": "事件标题",
  "body": "15 分钟后开始",
  "url": "/calendar?event={eventId}",
  "tag": "calendar-{eventId}",
  "eventId": "…",
  "startsAt": "2026-12-09T07:00:00Z"
}
```

- `body` 按收件人的语言：「现在开始 / N 分钟后开始 / 1 小时后开始 / 1 天后开始」，全天事件准时和提前一天是「今天的全天事件 / 明天的全天事件」。
- `startsAt` 是这一次（重复事件里的某一次）的开始时间。点通知打开 `url`。
- 提醒晚了超过 10 分钟（服务停过）就不发了。

### 桌面版用 `notification` 事件

Electron 里没有浏览器推送，桌面版靠 WebSocket 上的 `notification` 事件提醒：服务器在发浏览器推送的同时，
给同一批人推这个事件（内容一样）。网页在桌面版里、窗口不在前台时调外壳弹 Windows 通知，点通知跳到 `url`；
`mention` 为 true 时任务栏图标还会闪。浏览器里打开的网页忽略这个事件（提醒交给 service worker）。

桌面版连 `/ws` 时在 STOMP `CONNECT` 帧里带头 `chat-client: desktop`。一个人只要有一个桌面版连着，
新消息、来电、日历提醒就不给他发浏览器推送（安卓推送照发，测试推送照发）：不然同一台电脑上会弹两条，
点了浏览器那条，浏览器里没开着 Chat 就会另开一个 Chat 窗口。桌面版断线时算不在线，浏览器推送照常发。

这个事件不排队，只发给当时连着的设备。Windows 开着节能模式、电脑睡眠过、网络晃一下时桌面版会断线一会儿，
所以服务器在内存里记着每人最近 30 分钟、最多 20 条（`RecentNotices`，重启就没了，会话读过了就拿掉），每条带 `noticeId`。
桌面版第一次连上时 `GET /api/notifications/recent` 拿起点，之后每次重连带上收到过的最大号 `?after=`，
把漏掉的补弹出来（同一个会话只弹最新的一条，`frontend/src/desktop/missedNotices.ts`）。
外壳也告诉 Windows 别给 Chat 的进程降速（`desktop/native/power.cs`），节能模式下连接不容易断。
