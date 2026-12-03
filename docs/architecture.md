# 架构说明

完整计划（范围、风险、时间线）在团队文档「Teams 式聊天室第一版：架构与搭建计划」里，这里是给开发看的精简版。

## 一句话

一个 Spring Boot 4 后端（模块化单体）+ PostgreSQL + Redis，前端 React（网页、手机 PWA、Windows 桌面版共用），
上传的文件存在 VPS 硬盘上。正式环境是一台 VPS 上的四个容器：Caddy、后端、PostgreSQL、Redis。

```
浏览器 / PWA / 桌面版 ──HTTP（写、上传下载文件）──┐
          ▲                                        ▼
          └────────WebSocket（推送）──────── Caddy ── Spring Boot ── PostgreSQL
                                                         │        Redis
                                                         └── /opt/chat/data/files（VPS 硬盘）
```

## 后端模块（backend/src/main/java/app/chat/）

| 模块 | 负责 |
| --- | --- |
| identity | 注册、登录、登录会话、邀请链接、隐私同意 |
| team | 团队、成员、角色（admin / member / guest） |
| conversation | 会话、消息、seq、回复串、表情、未读、@提及 |
| file | 文件存储接口（FileStorage，第一版存硬盘）、附件、缩略图 |
| search | 消息搜索（pg_trgm） |
| realtime | WebSocket 推送、在线状态 |
| notification | 浏览器 / 桌面推送、免打扰 |
| shared | 权限策略、错误码、安全配置（所有模块都可以用） |

模块只能调用其他模块公开的类；`ModularityTests` 会在越界时失败。

## 消息怎么流动

1. 前端生成 `client_msg_id`，先显示「发送中」。
2. `POST /api/conversations/{id}/messages`。同一个会话的消息在前端排队一条一条发，断网时攒下的消息恢复后按写的顺序发出。
3. 后端在一个事务里：`last_seq + 1`（这一行被锁住直到提交，所以号码连续），插入消息（按 `client_msg_id` 去重，重复提交返回原来那条）。
4. 返回 `seq`，前端用服务器的这条替换掉「发送中」的那条。
5. 事务提交后，通过 WebSocket 把 `message.created` 推给会话所有成员（格式见 [events.md](events.md)）。
6. 客户端发现号码跳了或刚重连 → `GET /api/conversations/{id}/messages?after={syncSeq}` 补拉。

回复、编辑、撤回、表情走同样的路：先锁会话、取一个号、写库，提交后推 `message.updated`（回复是 `message.created`，
再加一条原消息回复数变化的 `message.updated`，两条同一个号）。每条消息有不变的 `seq`（排序）和最后一次变化的
`updatedSeq`。前端给每个会话记「已同步到第几号」，漏了就从那里补拉，离线期间旧消息的变化也会回来（ADR-0015）。

推送允许丢，写入不允许丢。前端所有来源的消息（第一页、翻历史、回复串、推送、补拉）都按 id 合并、
只留 `updatedSeq` 最新的版本、按 seq 排序，所以到达顺序不同，显示结果也一样。主列表只显示主消息，
回复在右侧的回复串面板里（地址栏 `?thread=消息id`）。代码在 `frontend/src/chat/sync.ts` 和 `messageStore.ts`。

@提及：正文仍是纯文本「@名字」，发送时另带 `mentionIds`（只保留会话成员）和 `mentionsAll`（只在频道里有效）。
会话列表的 `mentionCount` 是未读里 @我 或 @频道 的条数，侧栏显示为「需要你处理」。

改名字、语言、深浅色：identity 模块发 `UserEvents.ProfileChanged`，realtime 模块推 `me.updated` 给自己的所有设备、
改了名字时再推 `user.updated` 给同团队的人。

团队模块通过 `TeamEvents`（建团队、有人加入、有人被移出）通知会话模块，在同一个事务里同步执行：
新团队自动建默认频道，新成员（访客除外）自动进默认频道，被移出团队的人退出这个团队的所有会话。

## 数据模型（第一版 12 张表）

users · teams · team_members · invites · conversations · conversation_members · messages ·
message_reactions · attachments · mentions · push_subscriptions · consents。
除 users 外都带 `team_id`。字段细节以 Flyway 脚本为准。

## 关键决定

见 [adr/](adr/README.md)。
