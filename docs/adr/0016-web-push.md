# ADR-0016：页面关着时用标准 Web Push 发通知，加密和签名用 JDK 自带的库

- 状态：已接受
- 日期：2026-12-03

## 决定

- 页面关着也要收到 @ 通知，用浏览器标准的 Web Push（RFC 8030 / 8291 / 8292）：前端 service worker 订阅，
  后端把通知发给浏览器厂商的推送服务（Chrome / Edge 的 FCM 和 WNS、Firefox 的 Mozilla、Safari 的 Apple）。
- 通知内容按 RFC 8291（aes128gcm）加密，只有收件人的浏览器能解开；服务器身份用 VAPID（ES256 签名的 JWT）。
  都用 JDK 自带的 ECDH、HMAC、AES-GCM、ECDSA 实现（`notification/internal/WebPushCrypto.java`），不引入第三方推送库。
  测试用 RFC 8291 附录里的例子核对。
- VAPID 密钥：正式环境用环境变量 `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`；没设时自动生成，存进
  `VAPID_KEY_FILE`（默认 `./data/vapid.properties`）。换密钥后所有设备的旧订阅失效，要重新打开通知。
- 只往 `chat.push.allowed-hosts` 里的推送服务地址发（https，443 端口），订阅时就检查，防止有人填内网地址让服务器去请求（SSRF）。
  推送服务回 404 / 410 说明订阅没了，删掉。日志只记推送服务的域名和状态码，不记地址里的 token 和内容（ADR-0011）。
- 发不发的规则在后端（`PushNotifier.wants`）：会话级别「不通知」不发；频道只在 @我 / @频道 时发；私聊和小群看级别；
  免打扰时段按用户自己设的时区算。发送在事务提交后、在单独的虚拟线程上做，推送服务慢不拖慢发消息。
- 有正在看的窗口时由 service worker 决定不弹（服务器不知道页面是不是在前台）。
- 退出登录时先取消这台设备的订阅，免得下一个用这台电脑的人收到上一个人的消息。

## 原因

- 标准 Web Push 不用接各家的 SDK，网页、手机 PWA、Electron 桌面版共用一套。
- 加密和签名加起来两百行左右，JDK 都有现成的算法；第三方库（webpush-java 等）依赖 BouncyCastle，版本更新慢。
- 规则放后端：一个人有多台设备时只算一次，免打扰换设备也一样。

## 代价和放弃的方案

- 浏览器只在 https 或 localhost 下提供 service worker 和推送。局域网 IP（`http://192.168…`）上测不了，
  要用 localhost 或者部署后的 https 地址。
- iPhone 要先「添加到主屏幕」，用 PWA 打开才能收推送（iOS 16.4 起）。
- 桌面版连着时不给这个人发浏览器推送（2026-12-14 补充）：同一台电脑上会和桌面版的通知重复，点浏览器那条还会另开一个 Chat 窗口。
  代价是桌面版开着时，别的电脑上的浏览器也收不到推送；人就在桌面版前面，问题不大。识别方法见 `docs/events.md`「桌面版用 `notification` 事件」。
- 推送服务是厂商的，可能延迟或丢；通知只是提醒，消息本身以服务器为准，打开页面会补拉。
- 放弃：自己维持长连接（关了页面就断了）；放弃：只做桌面版系统通知（网页和手机收不到）。
