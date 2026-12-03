# ADR-0007：WebSocket 用 STOMP，每个用户订阅自己的事件队列

- 状态：已接受
- 日期：2026-12-03

## 决定

后端用 Spring 的 STOMP over WebSocket，按用户推送到 /user/queue/events；前端用 @stomp/stompjs。事件格式见 docs/events.md。

## 原因

两端都有成熟的库，自带心跳和重连。按用户推送而不是按频道订阅，客户端不用管理几百个订阅。

## 代价和放弃的方案

第一版用内置的简单代理，只支持一个后端实例。要跑多个实例时改用外部代理（RabbitMQ STOMP relay），业务代码不变。
