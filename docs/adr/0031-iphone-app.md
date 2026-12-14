# ADR-0031：iPhone App 用同一个 Capacitor 外壳，Ad Hoc 内部分发，推送直连苹果 APNs

- 状态：提议（等用户确认，设计见 `docs/superpowers/specs/2026-12-13-iphone-app-design.md`）
- 日期：2026-12-13
- 补充 [ADR-0020](0020-android-app-shell.md)（外壳）、[ADR-0021](0021-native-push.md)（原生推送）、[ADR-0022](0022-calls-livekit.md)（通话）

## 决定

- **同一个外壳**：在 `mobile/` 里加 Capacitor 的 iOS 平台（`mobile/ios/`），照旧打开线上网页版。原生代码用 Swift，
  插件还叫 `ChatShell`，方法名和参数和安卓一样（`frontend/src/native/bridge.ts` 是两边共同的约定），`getInfo` 的 `platform` 是 `'ios'`。
  iPhone 上没有的能力不实现，网页按「方法不存在就退回网页版」的老办法处理（ADR-0020）。
- **内部分发用 Ad Hoc**：在苹果开发者后台登记每台 iPhone（每年最多 100 台），打出来的包只有登记过的手机能装，不用苹果审核。
  安装包（`.ipa`）和安装清单（`manifest.plist`）放在服务器的 `/ios/`，在 iPhone 的 Safari 里点 `itms-services://` 链接安装；
  App 自己检查更新的办法和安卓一样读 `latest.json`，有新版时打开同一个安装链接。证书和描述文件一年一换，到期前要重新打包发一版。
  人多到 100 台不够、或者登记设备太麻烦时，改走 Apple Business Manager 的「自定义 App」（要过审核），到时另写 ADR。
- **推送直连苹果 APNs，不经过 FCM**：后端加 `ApnsPushGateway`（`provider = apns`）和 `ApnsVoipGateway`（`provider = apns_voip`），
  用苹果的 .p8 密钥签 ES256 令牌、经 HTTP/2 发，照 ADR-0016 / 0021 只用 JDK 自带的库。发不发、发给谁还是 `PushNotifier.wants` 算一次。
  - 新消息：普通的「提醒」推送，由 iOS 显示（App 被关掉时外壳没机会自己画），`thread-id` 和 `apns-collapse-id` 是会话 id。
  - 已读：静默推送（`content-available`），外壳清掉这个会话的通知。到不了就算了（和安卓一样）。
  - 来电：PushKit 的 VoIP 推送，外壳收到后必须马上交给 CallKit 显示系统来电界面（苹果的硬规定，不这样做 App 会被系统杀掉、以后收不到 VoIP 推送）。
  - Xcode 直接装的开发版用苹果的测试环境（sandbox），设备登记时带上 `sandbox`，后端按它选地址。
- **第一版不做原生相册面板和外壳上传**：iPhone 的 WKWebView 里 `<input type=file>` 直接打开系统的照片选择器，文件由 WebKit 交给网页，
  不经过桥，网页现有的分片上传就能传大文件。安卓那两块（ADR-0030）是为了躲安卓 WebView 的问题，iPhone 上先不用。

## 原因

- **为什么不用 FCM 转发**：iOS 上 FCM 的 data 消息只在 App 活着时才收得到，App 被关掉后要显示通知只能发 APNs 的提醒推送；
  来电的 VoIP 推送 FCM 根本不支持。两样都得直接和 APNs 打交道，那就全部直连，iPhone App 里也不用带 Firebase 的库。
- **为什么 Ad Hoc**：公司内部不到 100 台 iPhone，不想上架、不想等审核（ADR-0020 的初衷）；Ad Hoc 是苹果允许的、唯一不经审核又能长期用的办法
  （TestFlight 每个版本 90 天过期，企业账号苹果基本不批）。
- **为什么还是 Capacitor**：一套网页三端通用，外壳只补网页做不到的事；安卓已经验证过这条路。

## 代价

- 要一台 Mac（Xcode 只能在 macOS 上跑）和苹果开发者账号（每年 99 美元）；打 iPhone 的包、调试都得在 Mac 上。
- 每加一台新 iPhone 都要登记 UDID、重新生成描述文件、重新打包发一版；没登记的手机点安装会失败。
- 安卓的原生代码（推送、锁屏、分享、来电、通话画面）在 iPhone 上要用 Swift 再写一遍；以后改这些要改两边。
- 苹果的密钥（.p8）和签名证书要像安卓签名密钥一样保管在仓库外面。
- 放弃：经 FCM 发 iPhone 推送（见上）；TestFlight（90 天过期）；企业开发者账号（难批、违规会被吊销）；上架 App Store（要审核，只包网站的 App 常被拒）；
  只用「添加到主屏幕」的网页版（现在就能收推送，但没有来电响铃、Face ID 锁、分享进来，还要每个人自己添加）。
