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
- 会改变消息列表的事件（新消息、编辑、撤回、表情）都带 `seq`。编辑、撤回、表情占用新的 seq，补拉时一起拉回来（冲刺 3）。
- 新增事件类型先在这里登记再写代码。

| type | 什么时候发 | 发给谁 | conversationId / seq | data |
| --- | --- | --- | --- | --- |
| `message.created` | 新消息 | 会话所有成员（包括发送人的其他设备） | 有 / 有 | 完整的 Message（同 openapi） |
| `read.updated` | 自己在某台设备上读到某处 | 自己的所有设备 | 有 / 无 | `{ "lastReadSeq": 42 }` |
| `conversation.added` | 被加进一个会话（新私聊、被拉进频道或小群、新加入团队的默认频道） | 被加入的人 | 有 / 无 | 完整的 Conversation（以收件人的视角） |
| `conversation.removed` | 离开会话或被移出团队 | 离开的人 | 有 / 无 | `{}` |
| `conversation.members` | 会话成员变化 | 会话剩下的所有成员 | 有 / 无 | `{ "memberIds": [...] }` |
| `presence.changed` | 有人上线或下线（第一个连接建立、最后一个连接断开） | 和他同在某个团队的人 | 无 / 无 | `{ "userId": "…", "online": true }` |
| `message.updated` | 编辑或撤回（冲刺 3） | 会话所有成员 | 有 / 有 | 消息 id、新内容或 deleted 标记 |
| `reaction.changed` | 表情增加或取消（冲刺 3） | 会话所有成员 | 有 / 有 | 消息 id、表情、用户 id、是否添加 |
