# WebSocket 推送事件

客户端连接 `/ws`（STOMP），订阅 `/user/queue/events`。每个事件都是同一个外壳：

```json
{
  "type": "message.created",
  "conversationId": "c_123",
  "seq": 42,
  "occurredAt": "2026-12-03T10:15:00Z",
  "data": { }
}
```

规则：

- 先写数据库，再推送。推送可能丢，客户端靠 `seq` 发现缺口后自己补拉。
- 会改变消息列表的事件（新消息、编辑、撤回、表情）都带 `seq`。编辑、撤回、表情占用新的 seq，补拉时一起拉回来。
- 新增事件类型先在这里登记再写代码。

| type | 什么时候发 | data |
| --- | --- | --- |
| message.created | 新消息（含回复串里的回复） | 完整消息 |
| message.updated | 编辑或撤回 | 消息 id、新内容或 deleted 标记 |
| reaction.changed | 表情增加或取消 | 消息 id、表情、用户 id、是否添加 |
| read.updated | 自己在其他设备读到某处 | lastReadSeq |
| presence.changed | 有人上线或下线 | 用户 id、状态 |

（冲刺 2、3 实现时补全每个 data 的字段。）
