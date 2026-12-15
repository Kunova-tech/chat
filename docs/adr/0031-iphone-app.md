# ADR-0031：iPhone App 用同一个 Capacitor 外壳，GitHub 云端 Mac 打包、TestFlight 分发，推送直连苹果 APNs，先做来电

- 状态：提议（等用户确认，设计见 `docs/superpowers/specs/2026-12-13-iphone-app-design.md`）
- 日期：2026-12-13，2026-12-15 改（用户定了：没有 Mac，用 GitHub 云端 Mac；用 TestFlight；最急的是来电要响）
- 补充 [ADR-0020](0020-android-app-shell.md)（外壳）、[ADR-0021](0021-native-push.md)（原生推送）、[ADR-0022](0022-calls-livekit.md)（通话）

## 决定

- **同一个外壳**：在 `mobile/` 里加 Capacitor 的 iOS 平台（`mobile/ios/`），照旧打开线上网页版。原生代码用 Swift，
  插件还叫 `ChatShell`，方法名和参数和安卓一样（`frontend/src/native/bridge.ts` 是两边共同的约定），`getInfo` 的 `platform` 是 `'ios'`。
  iPhone 上没有的能力不实现，网页按「方法不存在就退回网页版」的老办法处理（ADR-0020）。
- **先做来电**：第一期就做 PushKit 的 VoIP 推送 + CallKit（锁屏、App 关着也弹系统来电界面、一直响），新消息推送一起做；
  Face ID、分享进来、原生通话画面往后放。2026-12-15 网页版修好了「页面点过以后来电会响」，但 iPhone 不让没被点过、锁屏、关着的网页出声，
  只有原生 App 的 CallKit 能做到像普通电话那样响。
- **没有 Mac，用 GitHub Actions 的 macOS 机器打包**：仓库是公开的，macOS 机器免费。工作流 `.github/workflows/ios.yml`
  平时只编译检查（模拟器，不签名）；手动触发或打 `ios-v*` 标签时签名、打包、上传 TestFlight。
  证书、描述文件、App Store Connect 的 API 密钥放在 GitHub 仓库的加密 Secrets 里（仓库公开，但 Secrets 不会出现在日志和分叉里）。
  签名用 fastlane `match` 以外最简单的办法：证书（.p12）和描述文件用 base64 存进 Secrets，工作流里导入临时钥匙串，跑完删掉。
- **分发用 TestFlight**：同事装苹果的 TestFlight App，点我们的公开邀请链接安装，以后有新版 TestFlight 自己提醒更新。
  不用登记每台 iPhone 的 UDID。每个版本 90 天过期，所以外壳没改时也要每两个多月重新上传一版（工作流定时提醒，或者每月自动打一版）。
  对外测试（公开链接）每个新版本第一次要过苹果的 Beta 审核（一般一天内）。
- **推送直连苹果 APNs，不经过 FCM**：后端加 `ApnsPushGateway`（`provider = apns`）和 `ApnsVoipGateway`（`provider = apns_voip`），
  用苹果的 .p8 密钥签 ES256 令牌、经 HTTP/2 发，照 ADR-0016 / 0021 只用 JDK 自带的库。发不发、发给谁还是 `PushNotifier.wants` 算一次。
  - 来电：PushKit 的 VoIP 推送，外壳收到后必须马上交给 CallKit 显示系统来电界面（苹果的硬规定，不这样做 App 会被系统杀掉、以后收不到 VoIP 推送）。
    免打扰里、铃声选了「关」的人照样报来电，CallKit 的铃声用静音文件（和安卓的 `silent=true` 一样）。
  - 新消息：普通的「提醒」推送，由 iOS 显示，`thread-id` 和 `apns-collapse-id` 是会话 id。
  - 已读、取消来电：静默推送（`content-available`）。到不了就算了，CallKit 的来电 45 秒后外壳自己结束。
  - TestFlight 的包用正式环境（production）的 APNs；以后在 Mac 上用 Xcode 直接装的开发版用测试环境（sandbox），设备登记时带上 `sandbox`。
- **第一期不做原生相册面板和外壳上传**：iPhone 的 WKWebView 里 `<input type=file>` 直接打开系统的照片选择器，网页现有的分片上传就能传大文件。

## 原因

- **为什么不用 FCM 转发**：iOS 上 FCM 的 data 消息只在 App 活着时才收得到；来电的 VoIP 推送 FCM 根本不支持。两样都得直接和 APNs 打交道。
- **为什么 TestFlight**：用户选的。不用登记 UDID、不限 100 台、更新由 TestFlight 推给同事，比 Ad Hoc 省事；代价是 90 天过期和 Beta 审核。
  企业账号苹果基本不批；正式上架 App Store 要过完整审核，只包网站的 App 常被拒。
- **为什么云端 Mac**：用户没有 Mac。GitHub 的 macOS 机器能编译、签名、上传，日常改网页不用出包，外壳改得不多。
- **为什么还是 Capacitor**：一套网页三端通用，外壳只补网页做不到的事；安卓已经验证过这条路。

## 代价

- 要苹果开发者账号（每年 99 美元）。公司名义要邓白氏编码（D-U-N-S），申请要一两周；个人名义快，但 TestFlight 里显示个人名字。
- 没有 Mac，就没有 Xcode 的断点和控制台：外壳的问题只能靠 TestFlight 装到真机上试、看外壳自己记的日志（设置 → 关于里能导出），一来一回慢。
  来电、推送在模拟器上测不了。外壳写得越简单越好；真卡住时再考虑租云端 Mac（按小时）或买一台 Mac mini。
- 每个 TestFlight 版本 90 天过期，到期前要重新上传。
- 安卓的原生代码（推送、锁屏、来电、通话画面）在 iPhone 上要用 Swift 再写一遍；以后改这些要改两边。
- 苹果的密钥（.p8）、签名证书在 GitHub Secrets 和服务器上，原件要像安卓签名密钥一样保管在仓库外面。
- 放弃：经 FCM 发 iPhone 推送；Ad Hoc（每台登记 UDID，限 100 台）；企业开发者账号；
  只用「添加到主屏幕」的网页版（没被点过、锁屏、关着时来电不响）。
