# iPhone App（设计）

日期：2026-12-13
状态：待用户确认
决定记录：[ADR-0031](../../adr/0031-iphone-app.md)

## 为什么做

iPhone 同事现在用「添加到主屏幕」的网页版，能收新消息推送（iOS 16.4 起），但是：

- 每个人都要自己在 Safari 里「添加到主屏幕」，很多人不会，或者直接在 Safari 里用，就收不到推送。
- 来电只能在 App 开着时响，锁屏、关掉时没有系统来电界面。
- 没有「打开 App 时验证身份」（Face ID），不能从相册、别的 App「分享」进来。

安卓 App（ADR-0020、0021、0030）这些都有了。这份设计说怎么用同一个外壳做 iPhone 版，以及分几期做。

## 要用户先定的事

| 事情 | 建议 | 说明 |
|---|---|---|
| Mac | 买一台最便宜的 Mac mini（M 系列、16 GB 内存） | Xcode 只能在 macOS 上跑。也能租云端 Mac，但真机调试、来电和通话要插着 iPhone 试，自己有一台省事得多 |
| 苹果开发者账号 | 用公司名义注册（每年 99 美元） | 要邓白氏编码（D-U-N-S，免费，等一两周）。个人账号也能用 Ad Hoc，但安装时显示的开发者是个人名字 |
| 测试用 iPhone | 至少一台，iOS 16 以上 | 推送、来电、Face ID 在模拟器上测不了或测不全 |
| 先做到哪一期 | 第一期（推送、Face ID、链接、更新） | 见下面「分几期」。第一期做完 iPhone 同事就不用再「添加到主屏幕」 |
| 大约多少台 iPhone | — | Ad Hoc 每年最多 100 台。要是会超过，改走 Apple Business Manager（要审核） |

## 目标

和安卓一样：打开就是线上网页版，网页更新了 App 里就是新的；外壳只补网页做不到的事。

- 包名（Bundle ID）：正式版 `app.chat.mobile`，开发版 `app.chat.mobile.dev`（「Chat 开发版」，连本机 Vite，用 Xcode 直接装），和安卓一样。
- 最低 iOS 16（和网页版推送的要求一样；最后以 Capacitor 9 的要求为准）。
- 网页那边照旧用 `frontend/src/native/bridge.ts`，`NativeInfo.platform` 加 `'ios'`，推送的 `provider` 加 `'apns'`。
  方法名、参数、事件和安卓一样；iPhone 没有的方法就不提供，网页本来就会先判断有没有（旧外壳也是这样处理的）。

## 分几期

### 第一期：外壳和推送（iPhone App 0.1.0）

| 能力 | 用户看到的 | 怎么做 |
|---|---|---|
| 打开网站 | 打开就是聊天，和手机网页版一样 | Capacitor `server.url`，`allowNavigation` 只有自己的域名，别的链接交给 Safari |
| 连不上服务器 | 外壳自己的「连不上服务器」页，有「重试」 | 和安卓一样用 `www/` 里的离线页 |
| 状态栏和安全区 | 刘海、灵动岛、底部横条不挡内容，状态栏颜色跟深浅色 | `setTheme`；网页已经用 `env(safe-area-inset-*)` |
| 推送 | App 关着也收到新消息通知，同一个会话的通知叠在一起，点了进那个会话；App 开着时不弹 | 直连 APNs 的提醒推送（见下面「推送」）。外壳在 `willPresent` 里对前台的消息推送不显示 |
| 读过清通知 | 在电脑上读了，iPhone 上那个会话的通知自己消失 | 静默推送 `type=read`，外壳按 `thread-id` 删掉已送达的通知。App 被用户从多任务里划掉后 iOS 不会叫醒它，这时要等下次打开 App 才清（和安卓的差别，写进 CHANGELOG） |
| 角标 | 桌面图标上的未读数 | 第一期：App 开着时网页把未读总数告诉外壳（新方法 `setBadge`），推送里不带数字，只在 App 打开过后更新。要推送时也准，后端要在每条推送里算这个人的未读总数，放到第二期 |
| 打开 App 时验证身份 | 和安卓一样：通知设置下面「打开 App 时验证身份」，Face ID / 触控 ID，失败用锁屏密码 | `LocalAuthentication`，`getLockSettings` / `setLockSettings` 和安卓同样的参数；切到后台时盖一层模糊，最近任务里看不到聊天内容 |
| 相机、相册、文件 | 拍照、选照片、选文件和 Safari 里一样 | WKWebView 的 `<input type=file>` 本来就开系统的照片选择器和相机，文件由 WebKit 交给网页，大文件用网页现有的分片上传，不经过桥 |
| 通话（临时） | App 开着时能打、能接（和网页版一样） | WKWebView 里的 WebRTC（iOS 14.3 起）。锁屏、后台时会断，第三期换成原生 |
| 链接打开 App | 邮件、别的 App 里的 `https://chat.kunzzgroup.com/...` 直接在 App 里打开 | Universal Links：网站放 `/.well-known/apple-app-site-association`（和安卓的 `assetlinks.json` 并排） |
| 更新 | 有新版时弹「有新版本」，点「更新」装新版；太旧的版本被挡住 | 读 `/ios/latest.json`（格式和安卓一样，多一个 `manifestUrl`），点更新打开 `itms-services://?action=download-manifest&url=…`，iOS 自己下载安装，装好后 App 重开。`checkForUpdate` 的返回和安卓一样 |
| 下载入口 | 在 iPhone 的 Safari 里打开网站，登录页和「更多」里有「安装 iPhone App」 | 读 `/ios/latest.json`，没有这个文件就不显示。小字写明：要先登记手机（找管理员），没登记的手机点了会提示「无法安装」。Ad Hoc 包用的是发布用的描述文件，应该不用开「开发者模式」，第一次在真机上装时验证 |

### 第二期：分享进来、推送里的头像和角标

| 能力 | 用户看到的 | 怎么做 |
|---|---|---|
| 分享进来 | 相册、文件、别的 App 里点「分享」→ Chat → 选聊天 → 内容放进输入框 | Share Extension（独立的小程序，有自己的内存上限，约 120 MB）。它只把文件复制到 App Group 共用目录、再打开 App，网页用现有的 `takeSharedItems` / `readSharedFile` / `finishShare` 取 |
| 通知里显示头像 | 通知左边是发消息的人的头像（像微信、Teams） | Notification Service Extension 下载头像，用 iOS 15 的「通讯通知」（`INSendMessageIntent`）显示。推送里带 `mutable-content: 1` 和头像地址 |
| 推送带角标数 | App 没开过也显示准确的未读数 | 后端发推送时算这个人的未读总数放进 `aps.badge`；读过的静默推送也带上新数字 |

### 第三期：来电和原生通话

| 能力 | 用户看到的 | 怎么做 |
|---|---|---|
| 来电 | 锁屏、App 关着时也像普通电话那样响，系统来电界面（接听 / 拒绝），通话记录里能看到 | PushKit VoIP 推送 + CallKit。外壳收到 VoIP 推送后**马上** `reportNewIncomingCall`（苹果规定，否则 App 被杀、以后收不到 VoIP 推送）。拒绝：外壳自己调 `POST /api/calls/{callId}/decline`（和安卓一样用 WebView 的 Cookie 和 XSRF 令牌） |
| 取消来电 | 对方挂了、在别的设备上接了，来电界面消失 | 不能用 VoIP 推送发（每条 VoIP 推送都必须报一个新来电），改用普通的静默推送 `type=call_cancel`；外壳活着时也会从网页听到。实在到不了，CallKit 30 秒后自己结束 |
| 原生通话画面 | 和安卓 0.5.0 一样：原生画的通话界面、画中画小窗，锁屏也不断 | LiveKit 的 Swift SDK，排法和按钮照 ADR-0030；`openNativeCall` 等方法和安卓同一套。CallKit 管音频会话，接听后直接进原生通话 |

注意：苹果不允许在中国大陆的 App Store 里用 CallKit。我们用 Ad Hoc 不上架，同事也不在大陆，不受影响；以后要上架大陆商店就得去掉。

## 推送（后端）

`native_push_devices.provider` 多两种（新的 Flyway 脚本改 CHECK 约束，加一列 `sandbox boolean NOT NULL DEFAULT false`）：

| provider | 谁登记 | 发什么 |
|---|---|---|
| `apns` | iPhone App 启动、token 变了时（`POST /api/notifications/devices`，多一个可选字段 `sandbox`） | 新消息、日历提醒（提醒推送）；已读、取消来电（静默推送） |
| `apns_voip` | 第三期，PushKit 给的另一个 token，同一个接口登记 | 只有来电 |

- **新网关** `ApnsPushGateway`、`ApnsVoipGateway`：实现现有的 `NativePushGateway`，`NativePushDispatcher` 按 provider 交给它们，规则不变。
  - 令牌：.p8 密钥签 ES256 的 JWT（JDK 自带），20–60 分钟换一次（苹果的要求）。
  - 发送：JDK `HttpClient` 走 HTTP/2，`https://api.push.apple.com`，`sandbox` 为 true 的设备发到 `api.sandbox.push.apple.com`。
  - 头：`apns-topic`（Bundle ID；VoIP 加 `.voip`）、`apns-push-type`（`alert` / `background` / `voip`）、`apns-priority`（提醒 10，静默 5）、
    `apns-collapse-id`（会话 id，取消来电是 `call-{callId}`）。
- **推送内容**（写进 `docs/events.md` 新的一节「原生推送（iPhone）」）：
  - 新消息：`aps.alert.title` / `body` 用浏览器推送已经算好的标题和摘要，`aps.thread-id` = 会话 id，`aps.sound = default`，
    自定义字段 `url`、`conversationId`、`mention`。私聊和 @我 用 `interruption-level: time-sensitive`（专注模式里也能到，用户可以在系统设置里关）。
  - 已读：`aps.content-available = 1`，`type=read`、`conversationId`、`seq`。
  - 来电（VoIP）：和安卓 `type=call` 一样的字段。
- **失效**：APNs 回 410（Unregistered）删掉设备；400 `BadDeviceToken` 只算失败、日志记错误码（多半是 sandbox 标错了，照 ADR-0021「格式错了不删」的原则）。
- **密钥**：.p8 文件开发时放 `backend/data/apns-key.p8`，服务器放 `/opt/chat/data/secrets/apns-key.p8`（和 FCM 的服务账号文件一样只读挂进容器）；
  `APNS_KEY_ID`、`APNS_TEAM_ID`、`APNS_TOPIC` 是环境变量。没配时不发 iPhone 推送，别的照常。不记 token 和内容（ADR-0011）。

## 网页这边要改的

- `native/bridge.ts`：`platform: 'android' | 'ios'`，推送 `provider` 加 `'apns'`，新方法 `setBadge?`。
- 通知设置：「推送还没配置好」等提示文字按平台写（iPhone 上关了通知要去「设置 → 通知 → Chat」）。
- 「下载安卓 App」旁边加「安装 iPhone App」（只在 iPhone 的 Safari 里显示）；在 iPhone App 里不显示网页版「添加到主屏幕」的提示。
- 返回键、`minimize` 在 iPhone 上没有（iPhone 没有返回键，左滑返回交给 WKWebView 的手势），网页不用改，本来就先判断有没有。

## 打包和发布

- `mobile/ios/` 由 `npx cap add ios` 生成，Xcode 项目里两个 Scheme（正式、开发），对应两个 Bundle ID。
- 新脚本 `mobile/scripts/release-ios.mjs`（在 Mac 上跑）：版本号还读 `mobile/package.json`（和安卓同一个版本号，两边一起出），
  `xcodebuild archive` + `-exportArchive`（Ad Hoc），写 `release/ios/Chat-<版本>.ipa`、`manifest.plist`、`latest.json`。
  打包前检查：签名证书和描述文件在、描述文件没过期、APNs 环境是 production（和这次给安卓加的 google-services.json 检查一样，缺了就停）。
- 服务器上 `/opt/chat/data/ios/`，Caddy 在 `/ios/` 提供下载（`.ipa` 的 MIME、`latest.json` 不缓存），步骤写进 `docs/runbook.md`「发布 iPhone 新版本」。
- 登记新 iPhone：同事在 Safari 里打开一个网页拿 UDID（我们自己放一个 `.mobileconfig` 描述文件，装了以后把 UDID 显示出来，不用连电脑），
  管理员把 UDID 填到苹果开发者后台，重新生成描述文件、打包发一版。步骤写进 runbook「登记新的 iPhone」。
- 签名证书、.p8 密钥都在仓库外面，和安卓签名密钥一样备份；证书和描述文件一年到期，runbook 写明到期前多久重新打包（建议提前一个月，管理后台可以显示到期日，以后再说）。

## 测试

- 后端：`ApnsPushGateway` 用假的 HTTP 服务器测请求头、JSON、410 删设备、400 不删（照 `FcmPushGatewayTests`）；JWT 签名和过期换新。
- 网页：`bridge.ts` 平台判断、通知设置里 iPhone 的提示文字、「安装 iPhone App」只在 iPhone Safari 里显示（vitest）。
- 外壳：不依赖 iOS 的逻辑（推送内容解析、更新版本比较）写 XCTest；推送、Face ID、来电、Universal Links 只能在真 iPhone 上手动验证，
  每期结束列一张手动检查表（照安卓华为推送的做法）。

## 不做的

- 不上 App Store、不用 TestFlight、不用企业开发者账号（ADR-0031）。
- 第一期不做原生相册面板和外壳上传（WKWebView 的文件选择已经够用）；以后真遇到 WKWebView 的内存或速度问题再做。
- iPad 版排版、Apple Watch、小组件、Siri。
- 「用 Face ID 代替密码登录」（和安卓一样，只做打开 App 时解锁）。

## 大概的工作量

| 阶段 | 内容 | 时间 |
|---|---|---|
| 准备 | Mac、开发者账号（等 D-U-N-S）、证书、APNs 密钥、登记测试机 | 1–2 周，主要是等 |
| 第一期 | 外壳、推送（含后端网关）、Face ID、Universal Links、更新和下载入口、runbook | 约 1–2 周 |
| 第二期 | 分享进来、通知头像、推送角标 | 约 1 周 |
| 第三期 | CallKit 来电、原生通话画面 | 约 2 周，要两台手机真打电话测 |
