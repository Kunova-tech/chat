# WebSocket 推送事件

客户端连接 `/ws`（STOMP over WebSocket，用登录 Cookie 认证；握手只接受同源的 Origin），
订阅 `/user/queue/events`。客户端不能发消息、不能订阅别的地址，写操作一律走 HTTP（ADR-0003）。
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
  就算删会话失败，每个请求（包括握手）也会查账号还能不能用（停用、没设过密码、不在 kunzz 都算不能用），不能用的会话当场作废、回 401。
  网页收到 401（或者断线后发现自己已经没登录）就回登录页，并记住原来的地址。
- 新增事件类型先在这里登记再写代码。

| type | 什么时候发 | 发给谁 | conversationId / seq | data |
| --- | --- | --- | --- | --- |
| `message.created` | 新消息（包括引用回复，带 `replyTo` 预览） | 会话所有成员（包括发送人的其他设备） | 有 / 有 | 完整的 Message（同 openapi） |
| `message.updated` | 编辑、撤回、表情增减 | 会话所有成员 | 有 / 有 | 完整的 Message（最新状态） |
| `read.updated` | 自己在某台设备上读到某处 | 自己的所有设备 | 有 / 无 | `{ "lastReadSeq": 42 }` |
| `conversation.added` | 被加进一个会话（新私聊、被拉进频道或小群、新加入团队的默认频道） | 被加入的人 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `conversation.updated` | 自己在某台设备上置顶或取消置顶、改了这个会话的通知级别 | 自己的所有设备 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `conversation.removed` | 离开会话、被移出团队（团队的所有频道，含私有频道）、团队被删除（每个频道） | 离开的人；团队被删时是频道的所有成员 | 有 / 无 | `{}` |
| `team.updated` | 被管理员加进团队、团队改了名、自己在团队里的角色变了（负责人或成员） | 被加入的人；改名时是团队的所有成员；角色变化时是那个人 | 无 / 无 | `{ "teamId": "…" }`，前端据此重新拉团队列表（左栏出现新团队、新名字、「新建频道」按钮） |
| `team.removed` | 被管理员移出团队，或团队被管理员删除 | 被移出的人；团队被删时是团队的所有成员 | 无 / 无 | `{ "teamId": "…" }`，前端据此刷新团队列表，正在看这个团队的人跳回「聊天」 |
| `conversation.members` | 会话成员变化 | 会话剩下的所有成员 | 有 / 无 | `{ "memberIds": [...] }` |
| `presence.changed` | 有人上线或下线（第一个连接建立、最后一个连接断开） | 全公司的在职同事（不含他自己） | 无 / 无 | `{ "userId": "…", "online": true }` |
| `user.updated` | 改名或换头像时发：管理员改了某人的名字（名字自己不能改），或者有人换了、删了头像照片（自己删或管理员删） | 全公司的在职同事（不含他自己） | 无 / 无 | `{ "userId": "…", "displayName": "…", "avatarUrl": "/api/users/{userId}/avatar/{版本}" }`，没有照片时 `avatarUrl` 是 `null` |
| `notification` | 有一条该提醒你的新消息（规则同下面的「浏览器推送」：会话通知级别、频道只看 @、免打扰） | 要提醒的那个人的所有设备 | 有 / 无 | 同浏览器推送的内容，另加 `"mention": true/false` |
| `me.updated` | 自己在某台设备上改了语言或深浅色、换了或删了头像照片，或者管理员改了自己的名字、删了自己的照片（改名或换头像时也发） | 自己的所有设备 | 无 / 无 | `{ "displayName": "…", "locale": "zh-CN", "theme": "dark", "avatarUrl": "…" }`，没有照片时 `avatarUrl` 是 `null` |

表情回应不单独发事件：表情变了，消息的 `reactions` 跟着变，发 `message.updated`。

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
  "senderAvatarUrl": "/api/users/{senderId}/avatar/{版本}"
}
```

- `url`：频道是 `/t/{teamId}/c/{conversationId}`；私聊和小群不属于团队，是 `/chat/c/{conversationId}`。
- `title`：发送人，频道加「 · #频道名」，小群加「 · 群名」，私聊只有名字。
- `body`：正文前 140 个字（空白合并成一个空格）；只有文件时是「📎 N 个文件」（按收件人的语言）。
- 同一个会话的通知用同一个 `tag`，新的替换旧的，不会堆一排。
- `senderId`、`senderAvatarUrl`：发消息的人和他的头像照片地址（桌面版拿来当通知图标）；他没有照片时 `senderAvatarUrl` 是 `null`。
- 什么时候发：
  - 会话通知级别是「不通知」：不发。
  - 频道：只有 @我 或 @频道 才发。
  - 私聊、小群：「所有消息」每条都发，「仅 @我」只在 @我 时发。
  - 免打扰里一律不发：每天的时段，或者选了的「全天」日子（两个开关互不相干，按收件人设置的时区算）。发送人自己不收。
- 有一个正在看的窗口（获得焦点且可见）时，service worker 不弹通知，页面里已经能看到了；测试推送例外。
- 点通知：已经开着的窗口跳到那个会话，没有就新开一个。


### 桌面版用 `notification` 事件

Electron 里没有浏览器推送，桌面版靠 WebSocket 上的 `notification` 事件提醒：服务器在发浏览器推送的同时，
给同一批人推这个事件（内容一样）。网页在桌面版里、窗口不在前台时调外壳弹 Windows 通知，点通知跳到 `url`；
`mention` 为 true 时任务栏图标还会闪。浏览器里打开的网页忽略这个事件（提醒交给 service worker）。
