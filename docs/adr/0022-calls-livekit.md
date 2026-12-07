# ADR-0022：通话用自托管的 LiveKit，后端只发入场券、记状态

- 状态：已接受
- 日期：2026-12-07

## 决定

- **音视频走自己服务器上的 LiveKit**（开源 SFU，自带 TURN）。后端不碰音视频，只做三件事：给会话成员发 10 分钟有效的入场券
  （JWT，房间名 = 通话 id，identity = 用户 id），记谁在响、谁在里面（表 `calls`、`call_participants`，V13–V15），
  听 LiveKit 的 webhook（`POST /api/livekit/webhook`，不登录、不要防伪令牌，靠同一对密钥签的 JWT 认人，请求体哈希要对得上）。
  代码在 `call` 模块，接口见 openapi 的 calls，推送见 `docs/events.md` 的 `call.*`。
- **端口和 TURN**：信令走 wss，给 LiveKit 一个子域名挂在 Traefik 的 443 后面；媒体用单端口 UDP（`7882/udp`），
  UDP 不通时退到 `7881/tcp`。TURN 先开 LiveKit 自带的 TURN/UDP `3478`，给挡 UDP 端口范围的网络用；
  TURN over TLS（要 443 以外的端口和证书，Traefik 的证书拿不到）以后再做。VPS 防火墙要放行这几个端口（用户自己在控制台操作）。
- **只改三个环境变量就能换成 LiveKit 云服务**：`LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET`，再在云服务控制台把 webhook 指向
  `https://<网站>/api/livekit/webhook`。代码不用改。
- **谁响铃**：私聊、小群里发起时，除主叫外的在职成员都响（停用的账号不响）；频道里发起就是开会，kind 记 `meeting`，谁都不响，
  成员看到「正在开会」（`call.updated`）。一个会话同时只有一个进行中的通话（唯一索引），再发起就是加入它。最多 20 人。
- **多设备响铃按人算**：一个人的浏览器、桌面版、手机一起响；在任何一台上接（`elsewhere`）或拒（`declined`），他所有设备都收到
  `call.stopRinging`，安卓手机收到 `type=call_cancel`（通知模块听 `CallEvents.RingingStopped`）。
- **对方正在通话中时照常响铃**，不回「忙」：被叫自己决定接不接（接了以后原来那个通话怎么处理由前端决定）。
  这样后端不用判断「在不在通话里」这种容易出错的状态（网页崩了、断网时 LiveKit 还没发 left）。
- **状态规则**（`CallService`，测试在 `CallFlowTests`）：
  - 第一个非主叫进来算接通（`answered_at`）。接通后有人离开不影响别人，房间里没人了才结束。
  - 私聊里被叫拒绝 → 结束（`declined`）；小群里没人接通、也没人在响了 → 结束（有人超时算 `missed`，否则 `declined`）。
  - 主叫在没人接通前离开 → 结束（`cancelled`），还在响的人停止响铃。
  - 响铃 30 秒没接记为未接（`missed`）；私聊因此结束（`missed`），小群里别人接了的照常继续。
  - 开始 60 秒还没有任何人真正连上 LiveKit（webhook 没来过 `participant_joined`）→ 结束，免得页面崩了留下一个永远「通话中」的通话。
    后台每 5 秒清理一次（`@Scheduled`）；测试里用可拨的时钟直接调 `sweep()`。
  - webhook 重复、乱序、找不到通话都安静地忽略：已经在里面的 joined 不算，不在里面的 left 不算；
    比上次离开还早的 joined、比这次进来还早的 left（按事件里的 `createdAt`，只到秒）是迟到的旧消息，不算。
  - 换设备、重连时 LiveKit 用同一个 identity 放新连接进来、踢掉旧连接，left 和 joined 谁先到不一定。所以按连接的 `sid` 认
    （`call_participants.livekit_sid`，V15）：只有现在这个连接的 left 才算离开；已经在里面的人又调 join（换设备）时，
    现在的连接记为「将被顶掉」（`replaced_sid`），它的 left 不算；离开后来了新 sid 的 joined 算重新进来，同一个 sid 的是旧消息。
    代价：拿了新入场券却没连上、旧设备又真的走了，要等客户端的 leave 请求或 LiveKit 的 room_finished 才算离开。
  - 每次改动在一个事务里，先锁住通话那一行；通话只被结束一次（`UPDATE … WHERE ended_at IS NULL`），结束它的请求在事务提交后写通话记录。
    写记录失败（比如主叫已经不在会话里）只记日志，通话照样算结束。
- **通话记录**：结束后在会话里放一条消息（以主叫的名义，`body` 为空，`call` 是结构化的通话信息），和普通消息同一个计数器、同一个
  `message.created`，断线补拉照旧（ADR-0015）。不能编辑、撤回、加表情，不进搜索。
  - **只有「未接来电」打扰人**：私聊、小群里没有任何人接通时，这条记录对除主叫外、从没进来过、也没拒接的人算未读（`messages.unread_for`），
    并照他们对这个会话的通知设置走正常的新消息推送（正文「未接来电」），不另发一条。拒接的人自己知道，不算未接。
  - 其他情况都**不算未读、不推送**：接通过的通话（小群里接通过但自己没参加的人也不算）、频道会议、主叫自己看到的记录。
  - 时长：接通到结束（没接通为 0）；会议从开始到结束。参加人数 = 进来过的人数（主叫算一个）。

## 原因

- 不按分钟付费，通话不经过第三方；公司几十人，一台 VPS 上的 LiveKit 足够，100 人以内不用扩容。
- LiveKit 有现成的浏览器、安卓 SDK 和 TURN，自己写 WebRTC 信令和 TURN 不划算；和云服务同一套接口，以后切过去只改配置。
- 状态放在我们自己的库里（而不是全靠 LiveKit 的房间状态），响铃、拒接、未接这些 LiveKit 不知道的事才有地方记，通话记录也才算得出来。

## 代价和放弃的方案

- 要自己开 UDP 端口、维护 LiveKit 的版本和监控（runbook「通话（LiveKit）」一节）。UDP 和 3478 都被挡的网络（极少数）要等 TURN over TLS。
- LiveKit 云服务：不用开端口，但按分钟收费、通话经过第三方。留着当退路。
- 「对方忙」：要准确知道一个人是不是还在别的通话里，断网、崩溃时容易误判成一直忙；先不做。
- webhook 的时间只到秒：同一秒里离开又进来，那次进来会被当成旧消息忽略（客户端自己的 join / leave 请求照样生效，影响很小）。
