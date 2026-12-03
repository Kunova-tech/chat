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
  撤回、加表情的旧消息），响应里的 `syncSeq` 就是新的位置。同一个号可能有两个事件（新回复和它的原消息），按已同步处理。
- 新增事件类型先在这里登记再写代码。

| type | 什么时候发 | 发给谁 | conversationId / seq | data |
| --- | --- | --- | --- | --- |
| `message.created` | 新消息或新回复 | 会话所有成员（包括发送人的其他设备） | 有 / 有 | 完整的 Message（同 openapi） |
| `message.updated` | 编辑、撤回、表情增减、原消息的回复数变化 | 会话所有成员 | 有 / 有 | 完整的 Message（最新状态） |
| `read.updated` | 自己在某台设备上读到某处 | 自己的所有设备 | 有 / 无 | `{ "lastReadSeq": 42 }` |
| `conversation.added` | 被加进一个会话（新私聊、被拉进频道或小群、新加入团队的默认频道） | 被加入的人 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `conversation.updated` | 自己在某台设备上置顶或取消置顶 | 自己的所有设备 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `conversation.removed` | 离开会话或被移出团队 | 离开的人 | 有 / 无 | `{}` |
| `conversation.members` | 会话成员变化 | 会话剩下的所有成员 | 有 / 无 | `{ "memberIds": [...] }` |
| `presence.changed` | 有人上线或下线（第一个连接建立、最后一个连接断开） | 和他同在某个团队的人 | 无 / 无 | `{ "userId": "…", "online": true }` |
| `user.updated` | 有人改了名字 | 和他同在某个团队的人 | 无 / 无 | `{ "userId": "…", "displayName": "…" }` |
| `me.updated` | 自己在某台设备上改了名字、语言或深浅色 | 自己的所有设备 | 无 / 无 | `{ "displayName": "…", "locale": "zh-CN", "theme": "dark" }` |

表情回应不单独发事件：表情变了，消息的 `reactions` 跟着变，发 `message.updated`。
