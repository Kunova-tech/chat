# 架构决定记录（ADR）

每个不能随便改的决定写成一页。新人先读完这些。要推翻一个决定，新写一页 ADR 说明原因，把旧的标成「已被 ADR-xxxx 取代」，不要直接改旧的。

| 编号 | 决定 |
| --- | --- |
| [0001](0001-self-build.md) | 自建，不在开源聊天系统上改 |
| [0002](0002-modular-monolith.md) | 一个后端服务（模块化单体） |
| [0003](0003-http-write-ws-push.md) | 发消息走 HTTP，WebSocket 只做推送 |
| [0004](0004-per-conversation-seq.md) | 每个会话的消息有递增编号 seq |
| [0005](0005-client-msg-id.md) | 客户端生成 client_msg_id，服务器按它去重 |
| [0006](0006-unified-conversation.md) | 频道、小群、私聊都是会话 |
| [0007](0007-stomp-user-queue.md) | WebSocket 用 STOMP，按用户推送 |
| [0008](0008-file-storage.md) | 文件存 VPS 硬盘，存储做成可替换的接口 |
| [0009](0009-cookie-session.md) | HttpOnly Cookie 会话，存 Redis |
| [0010](0010-tenant-isolation.md) | 每条数据带 team_id，权限检查集中 |
| [0011](0011-no-content-in-logs.md) | 日志不记消息内容 |
| [0012](0012-flyway-only.md) | 表结构只通过 Flyway 修改 |
| [0013](0013-electron-desktop.md) | 桌面版用 Electron 外壳 |
| [0014](0014-jdbc-client.md) | 数据访问用 JdbcClient 写 SQL，不用 JPA |
| [0015](0015-change-seq-sync-cursor.md) | 编辑、撤回、表情也取号，客户端按同步位置补拉 |
| [0016](0016-web-push.md) | 页面关着时用标准 Web Push 发通知，加密签名用 JDK 自带的库 |
| [0017](0017-companies-and-approval.md) | 同一个库按公司隔开，注册改成超级管理员审批（部分被 0018 取代） |
| [0018](0018-single-company-email-login.md) | 只有一家公司，邮箱登录，设密码链接，取代 0017 的多公司和临时密码（新人入口部分被 0024 取代，单公司部分被 0025 取代） |
| [0019](0019-company-chats-admin-teams.md) | 私聊和小群不属于团队，团队由管理员管（部分取代 0010 的团队隔离） |
| [0020](0020-android-app-shell.md) | 安卓 App 用 Capacitor 外壳加载线上网页版，内部分发、自己更新 |
| [0021](0021-native-push.md) | 安卓 App 用谷歌 FCM 和华为推送，按家分网关、规则只算一次（补充 0016） |
| [0022](0022-calls-livekit.md) | 通话用自托管的 LiveKit，后端只发入场券、记状态；多设备一起响，未接来电才算未读 |
| [0023](0023-calendar.md) | 日历单独一个模块：时间存 UTC 加时区名，重复只有整个系列，每 30 秒按 next_reminder_at 找到点的提醒 |
| [0024](0024-admin-adds-employees-temp-password.md) | 新人不能申请，由管理员添加（填好电话、部门），邮件发临时密码，第一次登录先改密码 |
| [0025](0025-multi-company-platform-admin.md) | 多家公司按 company_id 隔开，邮箱全局唯一，超级管理员开公司、管各家管理员，看不到员工和聊天（取代 0018 的单公司） |
| [0026](0026-departments-table.md) | 部门是每家公司自己维护的列表，中文名、英文名各一格，按界面语言显示；管理后台「部门」页增删改 |
| [0027](0027-personal-drive.md) | 「文件」页第二期个人网盘：每人一棵文件夹树、分享给同事 / 部门 / 团队（文件夹往下继承）、回收站 30 天、每人默认 5 GB，分享提醒进「动态」 |
| [0028](0028-channel-files-and-preview.md) | 「文件」页第三期：每个频道一个文件库（成员都能编辑，删别人的要团队负责人，团队空间默认 20 GB）、Office 文件经 Gotenberg 转 PDF 在页面里看、多选打包下载、最近打开和按名字搜索 |
| [0029](0029-versions-comments.md) | 「文件」页第四期：同名上传问传成新版本还是另存（留 20 个、90 天、算空间）、文件评论（贴在页上、@ 进「动态」）、频道里的文件更新提醒（合并、负责人能关）、收藏、管理员的「空间」页 |
| [0030](0030-android-native-gallery-and-call.md) | 安卓 App 0.5.0：相册面板和通话画面改成原生画（LiveKit 安卓 SDK、画中画），网页仍管选文件后的上传和通话的进出；旧外壳退回网页版 |
| [0031](0031-iphone-app.md) | 提议：iPhone App 用同一个 Capacitor 外壳，Ad Hoc 内部分发（每年最多 100 台），推送直连苹果 APNs（来电用 VoIP 推送 + CallKit），分三期做 |
| [0032](0032-sticker-favorites-and-company-packs.md) | 贴纸改成每人一个「收藏」（＋ 批量加、右键添加、面板里整理）加「公司贴纸」（贴纸编辑维护、草稿再发布），公司包可以只给选的人、部门、团队用 |
| [0034](0034-mac-screenshot.md) | Mac 版截图：同一套框选页面，截屏（ScreenCaptureKit）、找窗口、框浏览器网页（辅助功能）、提取文字（Vision）换成 Swift 小程序 chat-snap；快捷键 ⌥A；没签名的 App 每个版本可能要重新给「屏幕录制」 |
| [0033](0033-mac-desktop-without-apple-account.md) | Mac 桌面版不用苹果开发者账号：同一个 Electron 外壳打 universal dmg（ad-hoc 签名、不公证），在 GitHub 的 Mac 机器上打包，不自动更新只提示去下载；截图第一版只有 Windows |
| [0035](0035-channel-workgroups.md) | 频道里的「工作组」（Workgroups）：和话题一样挂在频道下面，但成员由频道主单独选，员工只看得到自己的工作组，频道主看得到全部 |
| [0036](0036-data-on-the-device.md) | 存在用户设备上的聊天数据（本地缓存、发件箱）：存最近 30 个会话各 50 条，退出登录、被服务器请出去、换人登录时清掉 |
| [0037](0037-subtopics.md) | 话题和工作组里的子话题：再多一层，成员跟着上一级走，工作组里的只有工作组的人看得到 |
| [0038](0038-open-files-in-chat.md) | 在聊天里打开文件：PDF、Word、PPT 一页页看，xlsx 由后端读成真的表格；引用某一页、某一格到消息里，格子的字由服务器读 |
| [0039](0039-edit-files-in-chat.md) | 在聊天里编辑 Excel、Word、PPT、PDF：用 Euro-Office（接法和 ONLYOFFICE 一样，能换），在单独的域名和隔离的网络里；改完存成新的一版，引用记着是第几版 |
| [0040](0040-edit-files-offline.md) | 断网时接着改 Excel、Word、PPT：改动存在这台设备上，连上网自动存成新的一版，别人改过就另存一份 |
| [0041](0041-new-files-from-chat.md) | 从聊天里新建表格、文档、演示：空白文件放在前端，走平时的上传和发送，一建好就发、发到了就打开编辑器 |
| [0042](0042-departments-follow-aios.md) | 部门跟着 AIOS：chat 每分钟去主系统拿一次部门名单，先对照、按了才生效；员工和谁在哪个部门还在 chat 管，拿不到名单就不动 |
| [0043](0043-files-in-their-own-tab.md) | 文件开在自己的标签页（桌面版是窗口）：「文件」页里点一下就这样开，聊天里的还是开在旁边、多一个按钮；手机照旧 |
| [0044](0044-work-from-aios.md) | 「工作」：在 chat 里看、交、验收 AIOS 派的工作，Head 也能派；资料只在 AIOS，chat 每次现拿，按邮箱认人；问 Head 时工作卡片跟着消息走 |
| [0045](0045-keep-compressed-media.md) | 聊天里的图片、视频默认只留压缩版：原片压好后再留 7 天，勾了「原图」的一直留；存到「文件」里的不动 |
