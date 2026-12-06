# ADR-0021：安卓 App 用谷歌 FCM 和华为推送，按家分网关、规则只算一次

- 状态：已接受（补充 ADR-0016）
- 日期：2026-12-06

## 决定

- **设备表** `native_push_devices`（V12）：每台手机一个 token，带上是哪家（`fcm` / `hms`）和 App 版本。App 启动、token 变了时登记
  （`POST /api/notifications/devices`），token 唯一：换人登录时改到新用户名下，一台手机只收当前登录的人的通知。每人最多留 20 台。
  退出登录时先注销这台设备（`POST /api/notifications/devices/remove`）。
- **哪家推送由手机决定**：外壳启动时有谷歌服务用 FCM，没有但有华为服务（HMS）用华为推送，都没有就告诉网页「这台手机收不到推送」，
  通知设置里写明原因（App 开着时 WebSocket 照常提醒）。
- **按家分网关、规则只算一次**：发不发、发给谁照 ADR-0016 的 `PushNotifier.wants` 算一次，然后浏览器订阅走 Web Push，
  安卓设备交给 `NativePushSender`。正式实现 `NativePushDispatcher` 按设备是哪家交给对应的 `NativePushGateway`（`FcmPushGateway`、`HmsPushGateway`），
  测试里换成记录下来的假实现。以后加荣耀、小米推送只是多一个网关。
- **两种推送**（格式见 `docs/events.md`「原生推送（安卓）」）：
  - 新消息 `type=message`：FCM 只发 data 消息，通知由外壳自己画（按会话合并、App 在前台不弹、读过能清掉）；
    华为用「通知消息」由系统代为显示（华为手机积极杀后台，透传消息常常到不了），点开用 intent 带站内地址进 App。
    同一个会话的旧推送被新的替换（FCM collapse_key / 华为通知 tag = 会话 id）。私聊和 @我 高优先级。
  - 已读 `type=read`：在任何设备上把会话读到更后面时，静默发给这个人的安卓设备，外壳清掉那个会话的通知（照 Teams）。低优先级，到不了就算了。
  - 来电 `type=call` 的格式先定好，外壳已能处理，后端在做通话时再发。
- **失效和失败**：FCM 回 404 / UNREGISTERED、华为回「token 无效」时删掉设备；400 之类（可能是我们的格式错了）只算失败，不删，
  免得一个 bug 清掉所有人的 token。那家没配密钥时也只算失败、设备留着，配好密钥后就能收到。
- **密钥位置**：FCM 服务账号 JSON 是文件（开发时 `backend/data/fcm-service-account.json`，服务器 `/opt/chat/data/secrets/`，只读挂进容器），
  华为的 App ID 和 Client Secret 是环境变量（`HMS_APP_ID`、`HMS_CLIENT_SECRET`）。都不提交、不打到日志里；没配时后端照常跑，只是不发原生推送。
  打进 APK 的 `google-services.json` 和华为 App ID 不是机密，但也不提交（跟着各自的 Firebase / 华为项目走）。步骤见 `docs/runbook.md`。
- 日志只记状态码和错误码，不记 token 和内容（ADR-0011）。只往代码里写死的谷歌、华为地址发，不经过 `chat.push.allowed-hosts`
  （那是给用户提交的 Web Push 地址防 SSRF 用的）。

## 原因

- 安卓 WebView 里没有浏览器推送（没有 Notification 和 service worker 推送），App 关着时只能靠系统级推送通道。
- 公司里有华为、荣耀手机：2019 年以后的华为没有谷歌服务，收不到 FCM，所以第一版就做两家。
- 规则只算一次，一个人有浏览器、桌面版、手机时免打扰和「不通知」处处一致。

## 代价和放弃的方案

- 要维护两家的账号和密钥（Firebase、华为 AppGallery Connect），密钥在服务器上单独放，不在每晚备份里（丢了在控制台再生成）。
- 没有谷歌服务也不是华为的手机（比如部分国产机）第一版收不到推送，通知设置里写明原因。
- 华为推送的点击跳转和到达只在华为真机或华为云测上能验证，模拟器上测不了。
- 放弃：只做 FCM（华为同事收不到）；用第三方聚合推送服务（多一个拿到消息摘要的第三方）；外壳常驻后台自己连 WebSocket（耗电，而且会被系统杀掉）。
