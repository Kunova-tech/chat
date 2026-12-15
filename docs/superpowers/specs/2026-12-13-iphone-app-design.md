# iPhone App（设计）

日期：2026-12-13，2026-12-15 改（没有 Mac 用 GitHub 云端 Mac、用 TestFlight、先做来电）
状态：待用户确认
决定记录：[ADR-0031](../../adr/0031-iphone-app.md)

## 为什么做

iPhone 同事现在用网页版（Safari 或「添加到主屏幕」）：

- **来电不一定响**：iPhone 只让被点过的网页出声。2026-12-15 修好后，页面开着并且点过一次时来电会一直响；
  但刚打开还没点过、锁屏、切到别的 App 太久、网页关着时都不响，最多是推送通知「叮」一声。用户要的是像普通电话一样响。
- 每个人都要自己「添加到主屏幕」才收得到推送，很多人不会。
- 没有「打开 App 时验证身份」（Face ID），不能从相册、别的 App「分享」进来。

只有原生 App 的 CallKit 能在锁屏、App 关着时弹系统来电界面、一直响。安卓 App（ADR-0020、0021、0030）这些都有了，
这份设计说怎么用同一个外壳做 iPhone 版，以及分几期做。

## 用户已经定的事（2026-12-15）

| 事情 | 定了什么 | 说明 |
|---|---|---|
| Mac | 不买，用 GitHub Actions 的 macOS 机器打包 | 仓库公开，免费。没有 Xcode 的调试器，外壳的问题靠 TestFlight 装到真机上试 |
| 怎么发给同事 | TestFlight | 同事装 TestFlight，点公开邀请链接安装；不用登记 UDID；每个版本 90 天过期 |
| 先做什么 | 来电要响 | 第一期就做 VoIP 推送 + CallKit |

## 还要用户准备的

| 事情 | 建议 | 说明 |
|---|---|---|
| 苹果开发者账号 | 用公司名义注册（每年 99 美元） | 要邓白氏编码（D-U-N-S，免费，等一两周）。个人名义几天就好，但 TestFlight 里显示的开发者是个人名字，以后改公司名义要迁移 App |
| 测试用 iPhone | 至少一台，iOS 16 以上；来电要两台设备（另一台可以是电脑或安卓） | 推送、来电在模拟器上测不了 |
| 账号开好以后 | 在开发者后台建 App ID、APNs 密钥（.p8）、发布证书；在 App Store Connect 建 App 和 API 密钥 | 一步步怎么点写进 runbook「iPhone App 第一次准备」，由用户自己点（要登录苹果账号），把文件放进 GitHub Secrets 和服务器 |

## 目标

和安卓一样：打开就是线上网页版，网页更新了 App 里就是新的；外壳只补网页做不到的事。

- 包名（Bundle ID）：`app.chat.mobile`（和安卓一样）。开发版以后有 Mac 时再说，第一期只有一个。
- 最低 iOS 16（以 Capacitor 9 的要求为准）。
- 网页那边照旧用 `frontend/src/native/bridge.ts`，`NativeInfo.platform` 加 `'ios'`，推送的 `provider` 加 `'apns'`。
  方法名、参数、事件和安卓一样；iPhone 没有的方法就不提供，网页本来就会先判断有没有。

## 分几期

### 第一期：外壳、来电、新消息推送（iPhone App 0.1.0）

| 能力 | 用户看到的 | 怎么做 |
|---|---|---|
| 打开网站 | 打开就是聊天，和手机网页版一样 | Capacitor `server.url`，`allowNavigation` 只有自己的域名，别的链接交给 Safari |
| 连不上服务器 | 外壳自己的「连不上服务器」页，有「重试」 | 和安卓一样用 `www/` 里的离线页 |
| 状态栏和安全区 | 刘海、灵动岛、底部横条不挡内容，状态栏颜色跟深浅色 | `setTheme`；网页已经用 `env(safe-area-inset-*)` |
| **来电** | 锁屏、App 关着、在别的 App 里时，都弹 iPhone 的系统来电界面，一直响到接听、拒绝或对方挂断；通话记录里能看到 | PushKit VoIP 推送 + CallKit。外壳收到 VoIP 推送后**马上** `reportNewIncomingCall`（苹果规定）。铃声用设置里选的那首（外壳带着三首铃声文件）；免打扰、铃声「关」时用静音文件，界面照样弹 |
| 接听 | 点接听后打开 App，进通话 | CallKit 的接听交给网页：外壳发 `call` 事件（和安卓一样的 `accept`），网页走现有的接听和 WebRTC。通话期间外壳告诉 CallKit「通话中」，锁屏上有绿色通话条 |
| 拒绝 | 点拒绝，对方看到「已拒绝」 | 外壳自己调 `POST /api/calls/{callId}/decline`（和安卓一样用 WebView 的 Cookie 和 XSRF 令牌），App 不用打开 |
| 取消来电 | 对方挂了、在别的设备上接了，来电界面消失 | 不能用 VoIP 推送发（每条 VoIP 推送都必须报一个新来电），用普通的静默推送 `type=call_cancel`；App 开着时也会从网页听到。都到不了时外壳 45 秒后自己结束 |
| 新消息推送 | App 关着也收到新消息通知，同一个会话的叠在一起，点了进那个会话；App 开着时不弹 | 直连 APNs 的提醒推送（见下面「推送」）。外壳在 `willPresent` 里对前台的消息推送不显示 |
| 读过清通知 | 在电脑上读了，iPhone 上那个会话的通知自己消失 | 静默推送 `type=read`。App 被从多任务里划掉后 iOS 不会叫醒它，要等下次打开 App 才清（和安卓的差别） |
| 相机、相册、文件 | 和 Safari 里一样 | WKWebView 的 `<input type=file>`，不经过桥 |
| 通话（临时） | 接通后在 App 里通话（和网页版一样）；锁屏后可能断 | WKWebView 里的 WebRTC。CallKit 管着音频会话，第三期换成原生通话画面后锁屏也不断 |
| 更新 | TestFlight 有新版时自己提醒 | 外壳不检查更新。网页版在 iPhone 的 Safari 里显示「安装 iPhone App」，链接是 TestFlight 的公开邀请链接（服务器上的 `/ios/latest.json` 里写着，没有这个文件就不显示） |
| 外壳日志 | 「设置 → 关于」里「导出 App 日志」 | 没有 Mac 调试，外壳把推送到达、CallKit 状态、出错记在本地（不记消息内容、token），出问题时导出发给开发 |

### 第二期：Face ID、链接、分享进来、通知头像、角标

| 能力 | 怎么做 |
|---|---|
| 打开 App 时验证身份 | `LocalAuthentication`，`getLockSettings` / `setLockSettings` 和安卓同样的参数；切到后台时盖一层模糊 |
| 链接打开 App | Universal Links：网站放 `/.well-known/apple-app-site-association` |
| 分享进来 | Share Extension 把文件复制到 App Group、再打开 App，网页用现有的 `takeSharedItems` / `readSharedFile` / `finishShare` 取 |
| 通知里显示头像 | Notification Service Extension + 「通讯通知」（`INSendMessageIntent`） |
| 角标 | 推送里带这个人的未读总数（`aps.badge`），App 开着时网页用 `setBadge` 告诉外壳 |

### 第三期：原生通话画面

和安卓 0.5.0 一样：LiveKit 的 Swift SDK，原生画的通话界面、画中画小窗，锁屏也不断；`openNativeCall` 等方法和安卓同一套（ADR-0030）。

注意：苹果不允许在中国大陆的 App Store 里用 CallKit。TestFlight 的公开链接也按地区，同事不在大陆，不受影响。

## 推送（后端）

`native_push_devices.provider` 多两种（新的 Flyway 脚本改 CHECK 约束，加一列 `sandbox boolean NOT NULL DEFAULT false`）：

| provider | 谁登记 | 发什么 |
|---|---|---|
| `apns` | iPhone App 启动、token 变了时（`POST /api/notifications/devices`，多一个可选字段 `sandbox`） | 新消息、日历提醒（提醒推送）；已读、取消来电（静默推送） |
| `apns_voip` | 同上，PushKit 给的另一个 token | 只有来电 |

- **新网关** `ApnsPushGateway`、`ApnsVoipGateway`：实现现有的 `NativePushGateway`，`NativePushDispatcher` 按 provider 交给它们，规则不变。
  `CallPushListener` 现在给安卓发 `CALL` / `CALL_CANCEL`，iPhone 上来电走 `apns_voip`、取消走 `apns` 的静默推送。
  - 令牌：.p8 密钥签 ES256 的 JWT（JDK 自带），20–60 分钟换一次（苹果的要求）。
  - 发送：JDK `HttpClient` 走 HTTP/2，`https://api.push.apple.com`，`sandbox` 为 true 的设备发到 `api.sandbox.push.apple.com`。
  - 头：`apns-topic`（Bundle ID；VoIP 加 `.voip`）、`apns-push-type`（`alert` / `background` / `voip`）、`apns-priority`（提醒、VoIP 10，静默 5）、
    `apns-collapse-id`（会话 id）、`apns-expiration`（来电 0：到不了就算了，免得过一会儿响一个早就挂了的电话）。
- **推送内容**（写进 `docs/events.md` 新的一节「原生推送（iPhone）」）：
  - 来电（VoIP）：和安卓 `type=call` 一样的字段（`callId`、`conversationId`、`kind`、`callerName`、`callerAvatarUrl`、部门、`silent`），
    外加 `callSound`（这个人选的铃声，外壳挑对应的文件）。
  - 新消息：`aps.alert.title` / `body` 用浏览器推送已经算好的标题和摘要，`aps.thread-id` = 会话 id，`aps.sound = default`，
    自定义字段 `url`、`conversationId`、`mention`。私聊和 @我 用 `interruption-level: time-sensitive`。
  - 已读：`aps.content-available = 1`，`type=read`、`conversationId`、`seq`。取消来电：同样静默，`type=call_cancel`、`callId`。
- **失效**：APNs 回 410（Unregistered）删掉设备；400 `BadDeviceToken` 只算失败、日志记错误码（照 ADR-0021「格式错了不删」）。
- **密钥**：.p8 文件开发时放 `backend/data/apns-key.p8`，服务器放 `/opt/chat/data/secrets/apns-key.p8`（和 FCM 的服务账号文件一样只读挂进容器）；
  `APNS_KEY_ID`、`APNS_TEAM_ID`、`APNS_TOPIC` 是环境变量。没配时不发 iPhone 推送，别的照常。不记 token 和内容（ADR-0011）。

## 网页这边要改的

- `native/bridge.ts`：`platform: 'android' | 'ios'`，推送 `provider` 加 `'apns'`。
- 来电：在 iPhone App 里，页面在后台时不弹网页的来电窗口、不放网页铃声（CallKit 已经在响），和安卓现在的 `silent` 判断一样。
- 通知设置：提示文字按平台写（iPhone 上关了通知要去「设置 → 通知 → Chat」）。
- 「下载安卓 App」旁边加「安装 iPhone App」（只在 iPhone 的 Safari 里显示，链接到 TestFlight）；在 iPhone App 里不显示「添加到主屏幕」的提示。

## 打包和发布（没有 Mac）

- `mobile/ios/` 在 GitHub 的 macOS 机器上由 `npx cap add ios` 生成一次后提交；之后改 Swift 代码直接改文件，靠工作流编译检查。
- 工作流 `.github/workflows/ios.yml`（`macos-latest`）：
  - 每次推送改到 `mobile/` 时：`cap sync ios` + `xcodebuild` 编译模拟器版（不签名），只检查能不能编译、跑 XCTest。
  - 手动触发或打 `ios-v*` 标签时：从 Secrets 导入发布证书和描述文件，`xcodebuild archive` + `-exportArchive`（App Store 方式），
    用 App Store Connect API 密钥上传到 TestFlight。版本号读 `mobile/package.json`（和安卓同一个版本号），构建号用工作流的运行次数。
- 要放进 GitHub Secrets 的：发布证书（.p12，base64）和密码、描述文件（App 和 VoIP 共用一个，base64）、App Store Connect API 密钥（.p8，base64）、Key ID、Issuer ID、Team ID。
  只给 `ios.yml` 的签名那一步用；分叉来的 PR 拿不到 Secrets。
- 90 天过期：工作流每月 1 号自动打一版上传（外壳没改也上传），TestFlight 永远有没过期的版本。
- 服务器上 `/opt/chat/data/ios/latest.json` 写 TestFlight 公开链接，Caddy 在 `/ios/` 提供。步骤写进 `docs/runbook.md`「iPhone App 第一次准备」「发布 iPhone 新版本」。

## 测试

- 后端：`ApnsPushGateway` / `ApnsVoipGateway` 用假的 HTTP 服务器测请求头、JSON、410 删设备、400 不删（照 `FcmPushGatewayTests`）；JWT 签名和过期换新；
  `CallPushListener` 给 iPhone 设备发 VoIP、取消发静默推送。
- 网页：`bridge.ts` 平台判断、iPhone App 里后台时不放网页铃声、「安装 iPhone App」只在 iPhone Safari 里显示（vitest）。
- 外壳：推送内容解析、铃声文件选择写 XCTest，在 GitHub 的 macOS 机器上跑。来电、推送只能在真 iPhone 上手动验证，
  第一期结束列一张手动检查表：锁屏来电、App 被划掉后来电、在别的 App 里来电、免打扰里来电、接听、拒绝、对方先挂、别的设备接了。

## 不做的

- 不上 App Store、不用 Ad Hoc、不用企业开发者账号（ADR-0031）。
- 第一期不做原生相册面板和外壳上传。
- iPad 版排版、Apple Watch、小组件、Siri。
- 「用 Face ID 代替密码登录」。

## 大概的工作量

| 阶段 | 内容 | 时间 |
|---|---|---|
| 准备 | 开发者账号（公司名义要等 D-U-N-S）、证书、APNs 密钥、App Store Connect 的 App 和 API 密钥 | 1–2 周，主要是等苹果 |
| 第一期 | 外壳、VoIP + CallKit 来电、新消息推送、后端两个网关、GitHub 打包上传、runbook | 约 2 周；账号下来之前能先写好后端网关、外壳代码、编译检查 |
| 第二期 | Face ID、Universal Links、分享进来、通知头像、角标 | 约 1–2 周 |
| 第三期 | 原生通话画面 | 约 1–2 周 |
