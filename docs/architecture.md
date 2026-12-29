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
| identity | 账号、管理员添加员工和临时密码、管理后台、邮箱登录、设密码链接、登录会话、隐私同意；多家公司和超级管理员的「公司」页（`/api/platform/**`，ADR-0018、ADR-0024、ADR-0025） |
| team | 团队、成员、角色（admin 即负责人 / member），团队只能管理员建、管（ADR-0019） |
| conversation | 会话（频道属于团队；私聊和小群不属于团队）、消息、seq、引用回复、表情、未读、@提及；`/api/chats`、`/api/users?ids` |
| calendar | 日历事件（提醒、会议邀请、重复）、回复、到点提醒的定时任务（ADR-0023） |
| file | 文件存储接口（FileStorage，第一版存硬盘）、附件、缩略图 |
| search | 消息和文件名搜索（pg_trgm），只读 SQL |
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

编辑、撤回、表情走同样的路：先锁会话、取一个号、写库，提交后推 `message.updated`。引用回复就是一条普通的新消息
（`message.created`），带着原消息的预览，不改原消息。每条消息有不变的 `seq`（排序）和最后一次变化的
`updatedSeq`。前端给每个会话记「已同步到第几号」，漏了就从那里补拉，离线期间旧消息的变化也会回来（ADR-0015）。

推送允许丢，写入不允许丢。前端所有来源的消息（第一页、翻历史、推送、补拉）都按 id 合并、
只留 `updatedSeq` 最新的版本、按 seq 排序，所以到达顺序不同，显示结果也一样。回复直接显示在聊天里，
气泡上方引用原消息（优先用本地最新版本，原消息被编辑、撤回后跟着变），点引用跳到原消息。代码在 `frontend/src/chat/sync.ts` 和 `messageStore.ts`。

@提及：正文仍是纯文本「@名字」，发送时另带 `mentionIds`（只保留会话成员）和 `mentionsAll`（频道和小群里有效，私聊不算；正文里有 @全部、@所有人或单独的 @all（大小写不分），从候选里选的、手打的都算；候选按界面语言写 @全部 或 @all）。
会话列表的 `mentionCount` 是未读里 @我 或 @all 的条数，侧栏显示为「需要你处理」。
只有被 @ 的人看到高亮（自己的名字或 @all 标出来、气泡左边一条紫色）；发消息的人和其他人看到的是普通文字。

改名字、语言、深浅色：identity 模块发 `UserEvents.ProfileChanged`，realtime 模块推 `me.updated` 给自己的所有设备、
改了名字时再推 `user.updated` 给同公司在线的人。

团队模块通过 `TeamEvents`（建团队、有人加入、有人被移出）通知会话模块，在同一个事务里同步执行：
新团队自动建默认频道，新成员自动进默认频道，被移出团队的人退出这个团队的所有频道（私聊和小群不受影响）。
团队只能由公司管理员建、改名、删除、加人、移人、指定负责人，团队可以没有负责人或没有成员；删团队只删它的频道和频道里的消息、文件。
管理员不是成员就看不到频道。

私聊和小群不属于团队（`conversations.team_id` 为空，频道一定有团队），同一家公司的在职同事都能互相开（不能跨公司），登录后直接到「聊天」（`/chat`），
不用加入任何团队。聊天里的人（包括已停用的同事）用 `GET /api/users?ids=` 取名字和头像。决定和权限（404 / 403）见 [ADR-0019](adr/0019-company-chats-admin-teams.md)。

多家公司（[ADR-0025](adr/0025-multi-company-platform-admin.md)）：同一个库，`users.company_id`、`teams.company_id` 把公司隔开，一个邮箱只属于一家公司。
别的模块找人都经过 identity 的 `UserDirectory`，它的方法带着「谁在看」（`colleagueIds`、`colleaguesAmong`、`searchColleagues`、`sameCompany`），
只返回同公司的人；会话、日历、在线、资料推送、表情包都靠它挡住别家公司的 id（404）。团队按建团队的管理员的公司算。
超级管理员（`users.platform_admin`）在「公司」页开公司、停用公司、管各家公司的管理员，看不到员工和聊天。

## 文件和图片

1. 选文件（按钮、拖进聊天、粘贴截图）后马上上传：`POST /api/conversations/{id}/attachments`，单个最大 2 GB（超过 8 MB 的先分片传：`/api/uploads`，传完带 `uploadId` 调这个接口，见 ADR-0008），
   一条消息最多 10 个。这时附件还没挂到消息上，只有上传的人看得到（输入框里的预览）。
2. 发消息时带 `attachmentIds`，在发消息的同一个事务里挂上去。只能挂自己在这个会话上传、还没挂过的。
   24 小时还没发出去的由 `FileMaintenance` 定时删掉。
3. 下载 `GET /api/files/{id}`：登录了但不在这个会话里返回 403 `not_member`（计划的验收要求；文件 id 是随机 UUID，猜不到），没登录 401。图片在页面里直接显示，其他文件一律当附件下载，
   响应带 `nosniff` 和 `sandbox` 的 CSP，改了扩展名的网页不会在我们的域名下运行。
4. 文件类型只看文件开头的字节，不信浏览器给的类型。PNG / JPEG 生成最长边 480 的缩略图（按 EXIF 方向转正），
   超过 5000 万像素的不做（防解压炸弹）。

文件放在 `FileStorage` 后面（第一版是硬盘目录 `chat.files.root`，ADR-0008），数据库只存 key 和文件名、大小、尺寸。

### 语音消息

语音消息就是一个附件，多两列 `duration_ms`（不为空就是语音）和 `waveform`（每格一个 0–9 的数字）：

- 录：`chat/voice.ts` 的 `VoiceRecorder` 用 MediaRecorder 录（Chrome / Edge / 安卓 webm，Safari / iPhone mp4，Firefox ogg），
  录音时每 100 毫秒量一次音量做波形，最长 2 分钟，不到 1 秒不发。浏览器录的 webm 里没有时长，所以时长由录音的一端量好，
  上传时放在 `?durationMs=&waveform=` 里；后端只认 webm / ogg / mp4 的文件头，时长 1–125000 毫秒，否则 400 `invalid_voice`。
  传好马上发一条只有这个附件的消息（不进输入框的附件列表），发不出去在输入框下面给「重试」。
- 放：`chat/VoicePlayer.tsx` 第一次点播放才下载，按记下的类型包成 blob 再放（下载接口一律回 octet-stream），
  所以网站 CSP 里有 `media-src 'self' blob:`（`deploy/Caddyfile`）。同一时间只放一段。
- 预览：通知写「🎤 语音 0:12」（`MessagePosted.voiceMs`），动态写「[语音] 0:12」（`MessageBrief.voiceMs`）。
- 麦克风只在 https 或 localhost 下有，局域网 IP 上点麦克风会提示原因。安卓 App 用通话已经申请的录音权限。

### 拍照和录视频

拍的照片、录的视频就是普通附件，放进输入框的附件列表，和选的文件一样上传（最大 2 GB；安卓 App 相册面板里选的最大 100 MB，因为要经过桥读进网页内存）。

- 安卓 App（有 `nativeCamera` 的外壳）：相机按钮弹底部面板「拍照 / 录像 / 从相册选」，分别点一个隐藏的
  `<input type="file" accept="image/*" capture>`、`accept="video/*" capture`、`accept="image/*,video/*"`。外壳的 `CaptureChromeClient`
  看到带 capture 的 image/* 或 video/* 就开系统相机，文件先建在相册 `DCIM/Chat`（`IMG_年月日_时分秒.jpg`、`VID_….mp4`），相机直接写进去，
  所以原图原视频一直在相册里；网页拿到的就是这个文件。视频超过 2 GB 加不上时提示「原视频已存在相册 Chat 文件夹」。
  相机录到 98 MB 自己停（`EXTRA_SIZE_LIMIT`，有的相机不管）。旧外壳里网页的摄像头弹窗只给拍照（WebView 的 MediaRecorder 录出来是黑的，
  录好的视频只在内存里，关掉就没了），提示先用手机相机录好再从曲别针选。
- 安卓 App 0.8.1 起（外壳信息有 `sheetCamera`）：输入框不再单放相机按钮，「+」的原生相册面板第一格是「相机」（0.11.1 前是「拍照」「录像」两格）
  （`GallerySheet` → `CaptureChromeClient.takePhoto` / `recordVideo`，同样存进 `DCIM/Chat`），拍好录好就发，和面板里选的一样走外壳上传、压缩。
  手机浏览器里「+」菜单本来就有「拍照」，也没有单独的相机按钮。

- 拍：`chat/CameraDialog.tsx`，像 WhatsApp 只有一个快门：按下不到 300 毫秒松开是拍照（canvas 存 JPEG），按够了开始录
  （MediaRecorder，优先 VP8 webm，720p、约 1.2 Mbps、最长 2 分钟，2 分钟大约 18 MB），松手停；按着往上滑 70 像素锁定，再点一下停。
  键盘上空格、回车一样（按一下拍照、按住录）。录好、拍好先预览，「重拍 / 用这张」。前后摄像头有两个以上才显示切换。
  摄像头一打开就连麦克风一起要（麦克风被拒就只开摄像头，录的视频没声音）。
  视频编码器第一次启动要好几秒，这期间录的是空的，所以摄像头一打开就开一个丢掉的录制预热，出了第一块数据才算好（最多等 5 秒）；
  按住时还没预热好就等它好了再开始录。还是录空了就提示，给「再试一次」。Edge 录的 mp4 只有声音没有画面，所以不先选 mp4。
- 放：`chat/VideoPlayer.tsx`，浏览器自带的 `<video controls>`，`preload="metadata"`、`#t=0.1` 让第一帧当封面。
  webm 里没有时长（`duration` 是 Infinity），`videoDuration.ts` 跳到最后一下再跳回来让浏览器算出来。
- 后端：认 webm（EBML 头）、mp4、mov（ftyp）的文件头，认出来才按 `video/*` 存、`inline` 地给（和图片一样，仍有 nosniff 和沙盒 CSP），
  光改扩展名的还是 octet-stream 下载。原文件带 `Accept-Ranges`，支持 Range（206），拖进度只下要的那段。ftyp 是 M4A 的当成音频。
- 摄像头只在 https 或 localhost 下有，局域网 IP 上会说明原因。安卓 App 用通话已经申请的摄像头权限。

## 搜索

`GET /api/search?q=`：在自己所在的所有会话（聊天和频道）里搜正文和文件名（`ILIKE '%词%'`，中文不用分词），
撤回的消息搜不到。pg_trgm 的 GIN 索引让它不用全表扫。成员检查写在 SQL 里（join conversation_members），
搜不到别人会话的内容。结果按时间倒序，用最后一条的 id 翻页。前端 Ctrl+K 打开搜索页，点结果跳到那条消息
（不在已加载的范围就往前翻页找，最多翻 20 页）。

## 动态

「动态」是和我有关的事的列表（被 @、被回复、消息被点表情、被邀请参加日历事件、被加进团队），activity 模块只听事件、不被别的模块依赖：
`MessageEvents.MessagePosted`（带 `replyToSenderId`）、`MessageEvents.ReactionAdded`、`CalendarEvents.Invited`、`TeamEvents.MemberJoined` 记条目，`MessageEvents.ReactionRemoved` 删掉取消了的表情那条，
`MessageEvents.ConversationRead` 把读到位置之前的 @ 和回复算已读。都在原事务提交之后另开事务处理，动态出问题只记日志，不影响发消息。
表 `activity_items` 不存正文：列表按 id 经 `MessageLookup`（会话）、`EventLookup`（日历，只返回这个人看得到的）、`TeamMembership.names`（团队）现查，
已经不在那个会话 / 团队里、事件看不到或已删除的条目不返回。保留 30 天，每人最多 500 条，每天清一次。WebSocket 事件见 [events.md](events.md) 的 `activity.*`。

## 通知

会话模块发消息后发 `MessageEvents.MessagePosted`（带每个收件人对这个会话的通知级别），notification 模块在事务提交后
按规则挑出要提醒的人，发浏览器推送（Web Push）。规则、加密、密钥见 ADR-0016 和 [events.md](events.md)「浏览器推送」。
同一批人还会经 WebSocket 收到 `notification` 事件，Windows 桌面版用它弹系统通知（Electron 不支持浏览器推送）。
每个会话的通知级别（所有消息 / 仅 @我 / 不通知）在会话标题栏的铃铛里改；免打扰在「设置 → 通知」下半（`/settings/notifications`）里改，跟着账号走：「每天定时」和「某几天全天」是两个独立的开关，改了马上保存。

## 数据模型（14 张表）

users · user_tokens · consents · teams · team_members · invites · conversations · conversation_members · messages ·
message_reactions · mentions · attachments · push_subscriptions · notification_settings。
业务数据（团队、会话、消息、附件）带 `team_id`，聊天（私聊、小群）里的行是空的；跟着人走的（users、user_tokens、consents、push_subscriptions、notification_settings）不带。字段细节以 Flyway 脚本为准。

## 关键决定

见 [adr/](adr/README.md)。

## Windows 桌面版

`desktop/` 是 Electron 外壳，加载线上网页版（ADR-0013），和网页、手机用同一套 React 代码。外壳只管：

- 托盘常驻（点关闭只是隐藏）、开机自动启动（安装版第一次运行时默认打开，登录 Windows 后打开窗口；0.2.0 起可以选「开机时在后台运行」，只待在托盘）、只开一个窗口；
- Windows 通知：网页收到 `notification` 事件、窗口不在前台时调外壳弹出，点通知跳到会话，被 @ 时任务栏闪；
- 任务栏角标：网页把聊天和所有团队的频道（不算设成「不通知」的会话）的未读数加起来，外壳画成叠加图标；
- `chatapp://invite/…` 邀请链接（邀请页已经去掉，旧链接打开时回首页）、断网时的离线页、自动更新（electron-updater，
  更新文件放在 Caddy 的 `/desktop/`）、右键剪切复制粘贴、拒绝摄像头之类的权限请求。

网页通过 `window.chatDesktop` 调外壳（`desktop/src/preload.ts`，前端类型 `frontend/src/desktop/bridge.ts`），
主进程只接受来自网页版地址的调用，跳转地址只接受站内路径。
