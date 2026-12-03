# ADR-0004：每个会话的消息有递增编号 seq

- 状态：已接受
- 日期：2026-12-03

## 决定

messages 表有 seq 字段，每个会话从 1 开始连续递增。在同一事务里先执行 UPDATE conversations SET last_seq = last_seq + 1 ... RETURNING last_seq，再插入消息。唯一约束 (conversation_id, seq)。

## 原因

断线补消息（GET /sync?after=seq）、未读数（last_seq − last_read_seq）、排序都靠它，逻辑简单可验证。

## 代价和放弃的方案

同一会话的并发写入会排队；对单个会话每秒几十条以内没有问题。放弃：只用时间戳排序（会重复、会乱序）。
