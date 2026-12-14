# ADR-0022：通话用自托管的 LiveKit，后端只发入场券、记状态

- 状态：已接受
- 日期：2026-12-07

## 决定

- **音视频走自己服务器上的 LiveKit**（开源 SFU，自带 TURN）。后端不碰音视频，只做三件事：给会话成员发 10 分钟有效的入场券
  （JWT，房间名 = 通话 id，identity = 用户 id），记谁在响、谁在里面（表 `calls`、`call_participants`，V22–V24），
  听 LiveKit 的 webhook（`POST /api/livekit/webhook`，不登录、不要防伪令牌，靠同一对密钥签的 JWT 认人，请求体哈希要对得上）。
  代码在 `call` 模块，接口见 openapi 的 calls，推送见 `docs/events.md` 的 `call.*`。
- **端口和 TURN**：信令走 wss，给 LiveKit 一个子域名挂在 Traefik 的 443 后面；媒体用单端口 UDP（`7882/udp`），
  UDP 不通时退到 `7881/tcp`。TURN 用 LiveKit 自带的：TURN/UDP `3478`，给挡 UDP 端口范围的网络用；TURN over TLS 走
  `turn.<域名>:443`，由 Traefik 按 SNI 终结 TLS、明文转到容器里的 5349（`external_tls: true`，5349 不对主机开放），只开 443 的网络也能通。
  TURN 转发媒体用固定的 `50000–50019/udp`（`relay_range`，compose 里发布）。VPS 防火墙要放行这几个端口（用户自己在控制台操作）。
- **只改三个环境变量就能换成 LiveKit 云服务**：`LIVEKIT_URL`、`LIVEKIT_API_KEY`、`LIVEKIT_API_SECRET`，再在云服务控制台把 webhook 指向
  `https://<网站>/api/livekit/webhook`。代码不用改。
- **谁响铃**：私聊、小群里发起时，除主叫外的在职成员都响（停用的账号不响）；频道里发起就是开会，kind 记 `meeting`，谁都不响，
  成员看到「正在开会」（`call.updated`）。一个会话同时只有一个进行中的通话（唯一索引），再发起就是加入它。最多 20 人。
  公告模式（`post_policy = leaders`）的频道里只有能发消息的人（负责人）能开会，别人 403 `announcement_only`、界面上没有「开会」；
  会已经开着时谁都能加入。会议结束的通话记录是系统写的，不算谁发的消息，公告模式不拦。
- **多设备响铃按人算**：一个人的浏览器、桌面版、手机一起响；在任何一台上接（`elsewhere`）或拒（`declined`），他所有设备都收到
  `call.stopRinging`，安卓手机收到 `type=call_cancel`（通知模块听 `CallEvents.RingingStopped`）。
- **对方正在通话中时照常响铃**，不回「忙」：被叫自己决定接不接（接了以后原来那个通话怎么处理由前端决定）。
  这样后端不用判断「在不在通话里」这种容易出错的状态（网页崩了、断网时 LiveKit 还没发 left）。
- **状态规则**（`CallService`，测试在 `CallFlowTests`）：
  - 第一个非主叫进来算接通（`answered_at`）。私聊接通后任何一方离开（挂断，或 LiveKit 说他断开、不是换设备）通话就结束（`completed`），不留另一个人对着空房间；小群、频道会议接通后有人离开不影响别人，房间里没人了才结束。
  - 私聊里被叫拒绝 → 结束（`declined`）；小群里没人接通、也没人在响了 → 结束（有人超时算 `missed`，否则 `declined`）。
  - 主叫在没人接通前离开 → 结束（`cancelled`），还在响的人停止响铃。
  - 响铃 30 秒没接记为未接（`missed`）；私聊因此结束（`missed`），小群里别人接了的照常继续。
  - 开始 60 秒还没有任何人真正连上 LiveKit（webhook 没来过 `participant_joined`）→ 结束，免得页面崩了留下一个永远「通话中」的通话。
    后台每 5 秒清理一次（`@Scheduled`）；测试里用可拨的时钟直接调 `sweep()`。
  - 漏了 webhook 的通话（最后几个人走的时候后端正好在重启，比如部署）：有人连上过、已经 2 分钟以上的通话，清理时每分钟问一次
    LiveKit 的 RoomService（`ListParticipants`，后端用同一对密钥签只管这个房间的令牌，地址 `LIVEKIT_API_URL`，正式环境是容器网络里的
    `http://livekit:7880`）；在会话里发起通话碰到已有的通话时也先问一次。房间不在了或空了就按上面的规则结束（30 秒内刚拿入场券的人在时不算空），
    不然新的来电会加入那个僵尸通话、对方不响。没配 LiveKit 或连不上时不知道，不据此结束（只记一行日志）。
  - webhook 重复、乱序、找不到通话都安静地忽略：已经在里面的 joined 不算，不在里面的 left 不算；
    比上次离开还早的 joined、比这次进来还早的 left（按事件里的 `createdAt`，只到秒）是迟到的旧消息，不算。
  - 换设备、重连时 LiveKit 用同一个 identity 放新连接进来、踢掉旧连接，left 和 joined 谁先到不一定。所以按连接的 `sid` 认
    （`call_participants.livekit_sid`，V24）：只有现在这个连接的 left 才算离开；已经在里面的人又调 join（换设备）时，
    现在的连接记为「将被顶掉」（`replaced_sid`），它的 left 不算；离开后来了新 sid 的 joined 算重新进来，同一个 sid 的是旧消息。
    代价：拿了新入场券却没连上、旧设备又真的走了，要等客户端的 leave 请求或 LiveKit 的 room_finished 才算离开。
  - 每次改动在一个事务里，先锁住通话那一行；通话只被结束一次（`UPDATE … WHERE ended_at IS NULL`），结束它的请求在事务提交后写通话记录。
    写记录失败（比如主叫已经不在会话里）只记日志，通话照样算结束。
- **通话记录**：结束后在会话里放一条消息（以主叫的名义，`body` 为空，`call` 是结构化的通话信息），和普通消息同一个计数器、同一个
  `message.created`，断线补拉照旧（ADR-0015）。不能编辑、撤回、加表情，不进搜索。
  - **只有「未接来电」打扰人**：私聊、小群里没有任何人接通时，这条记录对除主叫外、从没进来过、也没拒接的人算未读（`messages.unread_for`），
    并照他们对这个会话的通知设置走正常的新消息推送（正文「未接来电」），不另发一条。拒接的人自己知道，不算未接。
  - 其他情况都**不算未读、不推送**：接通过的通话（小群里接通过但自己没参加的人也不算）、频道会议、主叫自己看到的记录。
    写记录时不替主叫标已读（未读本来就不算自己发的消息）：通话中别人发来的消息和 @，通话结束后还是未读。
  - 时长：接通到结束（没接通为 0）；会议从开始到结束。参加人数 = 进来过的人数（主叫算一个）。
- **网页的来电提醒**：本地最多响 40 秒（服务器 30 秒算未接）；WebSocket 重连后先收起来电、重新拉进行中的通话，
  断线漏了 `call.stopRinging` / `call.ended` 也不会一直响、一直显示「通话中」。页面上开着模态框时来电窗口也用模态方式打开，叠在上面。
- **Windows 桌面版共享屏幕**：Electron 没有系统的选择窗口（只有 macOS 用系统的），外壳自己弹一个小窗口列出屏幕和窗口让人选；
  只对自己的网页开放，选择窗口开 sandbox、CSP 是 `default-src 'none'`，传回来的 id 必须是给出的那些之一（`desktop/src/picker.ts`）。
- 来电推送（安卓）不受「免打扰」时段影响：免打扰只管消息提醒，电话漏掉比晚看一条消息严重得多；不想被打扰的人关掉手机的音量或来电权限即可。
  2026-12-14 补充：来电照样推、照样弹窗，但免打扰（或专注时间）里不响铃、不震动；「设置 → 通知 → 声音」里也能把来电铃声关掉（ADR 不变，推送带 `silent`、`call.ringing` 带 `quiet`，见 docs/events.md）。
- **美颜**（2026-12-14 补充）：在自己设备上、发出去之前处理摄像头画面，服务器不碰。用显卡跑一个着色器：导向滤波磨皮（只在肤色范围里，
  轮廓保留，毛孔那层细纹理加回一部分）、皮肤美白（对数曲线）、红润（偏粉、饱和一点）、皮肤以外轻微锐化，照手机上「自然美颜」的做法，
  强度在 `beautyTuning`（安卓抄同样的数）。第一版只磨皮、阈值太大、整个画面提亮，画面发蒙，已经改掉；不用人脸识别模型，所以不瘦脸、不大眼，也不用下载模型。网页 `frontend/src/calls/beauty.ts`（LiveKit 的
  `setProcessor`；Chromium 用 MediaStreamTrackProcessor / Generator，别的浏览器用 canvas 的 captureStream），安卓原生通话
  `call/live/BeautyProcessor.kt`（WebRTC 的 VideoProcessor，OES 纹理在 GL 线程上画到自己的纹理，不经内存）。
  两边着色器一样，改一边要同步改另一边。开关记在设备上（网页 localStorage `chat.calls.beauty`，安卓 SharedPreferences `chat_calls`），
  一帧平均超过 45 毫秒就自动关掉并提示。安卓上处理器在第一次开摄像头时就装上（关着时原样交出去），
  不用 `LocalVideoTrack.restartTrack` 后装：LiveKit 安卓 SDK 2.32 换掉已发布的轨道后，统计还在读旧轨道，App 会崩。

## 原因

- 不按分钟付费，通话不经过第三方；公司几十人，一台 VPS 上的 LiveKit 足够，100 人以内不用扩容。
- LiveKit 有现成的浏览器、安卓 SDK 和 TURN，自己写 WebRTC 信令和 TURN 不划算；和云服务同一套接口，以后切过去只改配置。
- 状态放在我们自己的库里（而不是全靠 LiveKit 的房间状态），响铃、拒接、未接这些 LiveKit 不知道的事才有地方记，通话记录也才算得出来。

## 代价和放弃的方案

- 要自己开 UDP 端口、维护 LiveKit 的版本和监控（runbook「通话（LiveKit）」一节）。TURN over TLS 经过 Traefik，只能上线时在真实网络里验证。
- LiveKit 云服务：不用开端口，但按分钟收费、通话经过第三方。留着当退路。
- 「对方忙」：要准确知道一个人是不是还在别的通话里，断网、崩溃时容易误判成一直忙；先不做。
- webhook 的时间只到秒：同一秒里离开又进来，那次进来会被当成旧消息忽略（客户端自己的 join / leave 请求照样生效，影响很小）。
