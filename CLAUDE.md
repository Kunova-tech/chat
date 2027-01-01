# 给 Claude 的项目说明

Teams 风格的团队聊天室。怎么跑、目录是什么见 [README.md](README.md)，设计决定见 [docs/](docs/)。
这里只记开工前要知道、从代码里不容易看出来的东西。

## 开工前先看

- [CHANGELOG.md](CHANGELOG.md) 的「未发布」：上次提交之后改了什么还没提交。
- `git log` 和 `git status`：每个 Sprint 一个提交，提交信息分 Backend / Frontend / Docs 写了改动清单。
- 动到哪块就读哪份：接口 `docs/api/openapi.yaml`，推送事件 `docs/events.md`，同步规则 ADR-0015，
  权限 ADR-0010 和 ADR-0019（聊天不属于团队，团队由管理员管，404 / 403 的划分），数据访问 ADR-0014（JdbcClient，不用 JPA），浏览器推送 ADR-0016。

## 代码在哪

- 后端模块（Spring Modulith，边界由 `ModularityTests` 检查）：`backend/src/main/java/app/chat/<模块>/`，
  模块对外的东西放模块根包，其他放 `internal/`。模块之间用事件（`TeamEvents`、`UserEvents`），不直接调对方 internal。
  - identity：账号、公司和超级管理员的「公司」页（ADR-0025）、个人资料的头像和封面照片（`AvatarService`、`CoverService`，`users.cover_key` V67，文件都在头像目录）、管理后台（添加员工、临时密码；「部门」页，表 `departments`、`users.department_id`，中英文名按界面语言显示，ADR-0026，`users.department` 文字列不用了；一个人可以在几个部门（V92）：`users.department_id` 是主部门，别的在 `user_more_departments`，查人在哪些部门、部门里有谁用视图 `department_people`，前端 `profile/details.ts` 的 `allDepartments`；部门图标 V68（同一个脚本加的 `head_id` 负责人列已经不用了），前端 `admin/DepartmentParts.tsx`；部门频道 V69 表 `department_channels` 归会话模块（`DepartmentChannels`，只记部门的日报写在哪个频道，不拉人、不踢人；日报开关 V70 `daily_report`、提醒时间 V71 `daily_report_at`（V74 `daily_report_sent.sent_times`：改了时间当天再提醒一次，同一个时间只提醒一次），提醒由通知模块的 `DailyReportJob` 发，和日历提醒共用 `DirectNotices`）；部门可以跟着主系统 AIOS（ADR-0042，V88 `departments.aios_id`、表 `aios_links`）：公司都来自 AIOS 的集团或公司（V91），在「所有公司」开通，每家只问自己那一个、别的商户的东西不能出现在任何一家里；`AiosSyncJob` 每分钟经 `AiosClient` 一家家拿名单、`AiosLinks` 照着改，AIOS 的名字放在 `name_en`，员工不跟；前端 `admin/AiosPairing.tsx`、`AiosParts.tsx`、`aiosMatch.ts`（同名自动对上的规则和 `AiosLinks.apply` 两边一起改），测试用 `FakeAios`；AIOS 的代码在另一个私有仓库，不要放进这里）、登录、设密码链接、邮件；更新内容（V82 表 `release_notes`、V86 改成一篇一篇写（`content`，正文是 HTML，前端只按 `releases/richText.tsx` 的单子显示）、谁读了 `release_reads`，所有公司共用，`ReleaseService`；`/api/platform/releases` 写，只有超级管理员；`/api/releases` 看、标已读；弹通知（`ReleaseEvents.Published`）和推 `releases.changed` 由通知模块的 `ReleaseNoticeListener` 做，前端 `admin/UpdatesTab.tsx`、`ReleaseEditor.tsx`，看的在 `releases/`：竖栏的铃铛 `RailBell.tsx`、整页 `/updates`，不进「动态」，版本号规矩 `ReleaseVersion` 和 `admin/releaseVersion.ts` 两边一起改，见 runbook）；team：团队、成员（团队只能管理员建、管，没有邀请，ADR-0019）；conversation：会话、消息、表情、@、频道里的话题和工作组（工作组 ADR-0035：`conversations.workgroup`，成员由频道主从团队里单独选，可以不在频道里（那些人左栏里频道只是一行标题 `OutsideChannels`），前端 `chat/workgroups.tsx`；话题、工作组里的子话题 ADR-0037：`parent_id` 指向上一级，成员跟着上一级，`listRules.ts` 的 `isSubtopic`）、链接卡片（`LinkPreviewService`，前端 `chat/LinkCard.tsx`；Google 表格、文档、幻灯片单独一种，没开放的没有名字，认网址的规则 `GoogleFiles.java` 和 `chat/googleFile.ts` 两边一起改）、贴纸（ADR-0032：每人一个收藏、公司贴纸包和贴纸编辑、每个包「谁能用」，`StickerService`；面板、聊天里用的小图由 `StickerViews` 在后台做，前端经 `chat/stickerView.ts` 取，不要直接显示 `sticker.url`（原图几 MB）；前端 `chat/StickerPanel.tsx`、`StickerPackDialogs.tsx`、`stickerUploads.ts`，管理后台在员工详情里 `admin/StickerEditorSwitch.tsx`）；realtime：推送、在线（自己设的状态像 Teams：表 `presence_choices`，`PresenceChoices`，`GET/PUT /api/me/presence`，前端 `chat/PresencePicker.tsx`；「请勿打扰」经 `Presence.doNotDisturbAmong` 让 `QuietLookup` 静音）。
  - file：上传下载、缩略图（实现 conversation 的 `MessageAttachments`）；「文件」页（`/files` 就是「我的文件」，只放存进来的文件，不列会话里发过的，ADR-0027 最后一段；`FileCenterController`、收藏表 `file_stars` 只剩以前收藏过的聊天附件在用，前端在 `frontend/src/files/`）；个人网盘（ADR-0027，`/files/drive`、`/files/shared`、`/files/trash`，`DriveService` / `DriveRepository`，表 `drive_items`、`drive_shares`、`drive_quotas`，前端 `frontend/src/files/drive/`；分享经 `DriveEvents.Shared` 进「动态」的 `file_shared`，activity 经 `DriveLookup` 现查；默认空间 `CHAT_DRIVE_DEFAULT_QUOTA`）；
    频道文件库、预览、打包下载、最近打开、按名字搜索（ADR-0028，`drive_items.channel_id`，团队空间表 `drive_team_quotas`，`/files/team/:teamId`、`/files/channel/:channelId`，
    视频上传时由 ffmpeg 截封面、量时长（`VideoPosters`，`attachments.video_ms`，API 字段 `videoMs`，不占语音用的 `durationMs`；本机没装 ffmpeg 就没有封面，封面测试会跳过，CI 和镜像里装了）；
    视频传原片，服务器在后台一次一个转 1080p 播放版（`VideoPlays`，`attachments.play_*` V57、`drive_items.play_*` V58），聊天里播放走 `/api/files/{id}/play`（前端 `playUrl`），网盘预览走 `/api/drive/items/{id}/play`（`drivePlayUrl`），下载还是原片；前端不再在本机压视频；
    图片也一样：512 KB 以上的 JPEG、PNG 由 `ImageViews` 在后台缩一份最长边 2560 的屏幕版，存在同样的 `play_*` 里（V66 把老图片排进队），查看器 `chat/ImageViewer.tsx` 的 `ViewerImage` 先垫缩略图、再换屏幕版、放大细看时换原图；
    原片默认只留 7 天（ADR-0045，V93，`Originals` 每小时把到期的换成压缩版，换完 `compressed`）：发的时候选「原图」（`keepOriginals`，前端 `chat/KeepOriginal.tsx`）的一直留，存到「文件」里的不动；
    转发、存到「文件」和原来的共用硬盘上同一份（`FileStorage.copy`，硬链接），所以存好的文件不能在原地改；
    发之前剪视频：前端 `chat/VideoEditor.tsx` 只定剪法（`VideoEdit`，草稿的 `videoEdit`），原片传完后 `POST /api/files/{id}/edit` 由 `VideoEdits` 用 ffmpeg 同步重新编码成一个新的未发附件，草稿发的是剪好的那个（`attachmentDrafts.ts` 的 `settle`）；裁剪、旋转的几何和图片编辑器共用 `snip/crop.ts`；
    Office 文件经 `docs` 容器（Gotenberg）转 PDF，`DocumentPreviews` / `DriveDownloads`，前端预览 `files/drive/DrivePreview.tsx` 用 pdf.js；开发时 `docker compose -f deploy/compose.dev.yml up -d docs`）；
    在聊天里打开文件、引用某一页某一格（ADR-0038，`AttachmentPreviews` / `SheetGrids`，`attachments.preview_key`、`messages.file_quote` V81；前端 `chat/openFile.ts`（`FileOpener`）、`FilePane.tsx`、`SheetGrid.tsx`、`fileQuoteDraft.ts`、`FileQuoteCard.tsx`）；
    在聊天里编辑（ADR-0039，Euro-Office，接法同 ONLYOFFICE）：`OfficeEditing` / `OfficeTokens` / `AttachmentVersions`，`attachments` 那行永远是最新一版、换下来的在 `attachment_versions`（V83），改附件经 conversation 的 `AttachmentChanges`；
    前端 `chat/FileEditor.tsx`、`FileHistoryDialog.tsx`，编辑器在自己域名的 iframe 里，外框 `deploy/office/editor.html` 改了要把 `FileEditor.tsx` 的 `?v=` 加一；手机上底部那一排和面板的样子在 `deploy/office/phone.js`（改了连 `editor.html` 里的 `phone.js?v=` 也加一），⋯ 的单子是 `files/drive/PhoneFileMenu.tsx`；「文件」页同一套，docx、xlsx、pptx 点开就是编辑器、没权限的是只读（`OfficeEditing.openDrive`、`DriveVersions.openable` / `saveEdited`，前端 `DrivePreview.tsx` 的 `direct`，共用 `chat/useFileEditing.ts`）；提前下载编辑器 `chat/warmOffice.ts` + `deploy/office/preload.html`；开发时 `docker compose -f deploy/compose.dev.yml up -d office`，e2e 设 `E2E_OFFICE=1`；断网接着改（ADR-0040）：外框里拦断线，前端 `chat/offlineEdits.ts`、`app/OfflineEditsNote.tsx`，后端 `OfficeOffline` / `OfficeServer`，升级编辑器镜像要重跑 e2e；电脑上文件开在自己的标签页、桌面版开在自己的窗口（ADR-0043）：`files/apart.ts`、`files/OpenedFilePage.tsx`（`/open/…`，在外框外面，不连推送），新加打开网盘文件的地方用 `files/drive/OpenFile.tsx`；新建空白的表格、文档、演示（ADR-0041）只在前端：`files/newFile.ts`、`NewFileDialog.tsx`、空白文件 `files/blank/`，入口在 `Composer.tsx` 和 `drive/NewMenu.tsx`，安卓 App 在原生相册面板底下（`GallerySheet.java` 的 `newFilesRow`，网页传 `newFiles`）；
    版本历史、文件评论、频道里的文件更新提醒、收藏、管理后台「空间」页（ADR-0029，表 `drive_versions`、`drive_comments`、`drive_stars`、`drive_channel_settings`，`DriveVersions` / `DriveComments` / `DriveAdmin`；
    提醒是系统消息 `file_updated`，file 经 conversation 的 `FileNotices` 写；评论 @ 经 `DriveEvents.Commented` 进「动态」的 `file_comment`；前端 `files/drive/VersionsPanel.tsx`、`CommentsPanel.tsx`、`SameNameDialog.tsx`、`chat/FileNoticeCard.tsx`、`admin/StorageTab.tsx`）；search：只读 SQL 搜索；
    notification：浏览器推送、免打扰和声音设置（听 `MessageEvents.MessagePosted`，ADR-0016；提示音、铃声的选择 `Sounds`，存在 `notification_settings`，「谁在免打扰」经 `shared/quiet/QuietStatus` 给通话模块用；前端 `notifications/sounds.ts`、`messageSound.ts`，声音文件由 `scripts/make-sounds.mjs` 生成）；桌面版断线（节能模式、睡眠）期间的通知记在内存 `RecentNotices`，重连后经 `GET /api/notifications/recent` 补弹（前端 `desktop/missedNotices.ts`），外壳用 `power.exe` 关掉 Windows 的后台降速；
    calendar：日历事件、邀请回复、提醒（ADR-0023），每人的时区和工作时间、资料卡上的空闲忙碌（`AvailabilityService`，表 `calendar_settings`）：`ReminderJob` 每 30 秒按 `next_reminder_at` 找到点的事件，由 notification 的 `CalendarReminderListener` 推送，前端在 `frontend/src/calendar/`；
    activity：「动态」通知中心，只听事件记条目（`MessagePosted`、`ReactionAdded`、`CalendarEvents.Invited`、`TeamEvents.MemberJoined`、`ConversationRead`、`DriveEvents.Shared`），
    不存正文，列表按 id 经 `MessageLookup` / `EventLookup` / `TeamMembership.names` 现查，前端在 `frontend/src/activity/`，路由 `/activity`（点开的会话是 `/activity/c/:id`、`/activity/t/:teamId/c/:id`）；
    work：「工作」（ADR-0044）：AIOS 派的工作在 chat 里看、交、验收，Head 也能派（`AssignForm.tsx`；固定工作、交接只在 AIOS）。资料和规矩都在 AIOS，`WorkService` 按邮箱认人、经 `AiosWork` 当场转过去，chat 只记谁有账号、红点、通知拿到哪里（V89）；`WorkSyncJob` 每 10 秒问一次变化，弹通知和早上 9 点的提醒由通知模块的 `WorkNoticeListener`、`WorkMorningJob` 发；前端 `frontend/src/work/`（路由 `/work`，`?item=` 打开一项），
    「问 Head」的卡片是消息的 `workCard`（`work/workCard.ts`、`WorkCardView.tsx`）；颜色在 `styles/workCard.css`，和 AIOS「我的工作」同一套，两边一起改；测试用 `FakeAios`；
    call：音视频通话（ADR-0022）：`CallService` 管状态，`LiveKitTokens` 发入场券、验 webhook，音视频走自己搭的 LiveKit，前端在 `frontend/src/calls/`；美颜在设备上处理（网页 `calls/beauty.ts`、安卓 `call/live/BeautyProcessor.kt`，两边着色器要一起改，ADR-0022「美颜」）。
    LiveKit 三项配置（`LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`）没填时发起、加入通话回 503 `calls_unavailable`，别的功能不受影响；
    prod 配置拒绝开发用的 `devkey` / `secret`。部署见 `docs/runbook.md`「通话（LiveKit）」，配置 `deploy/livekit.yaml`。
- 数据库只能加新的 Flyway 脚本：`backend/src/main/resources/db/migration/V<n>__*.sql`，不改旧脚本。
- 前端：`frontend/src/` 按功能分（auth、teams、chat、calendar、profile、settings、search、notifications、desktop、admin），接口在 `api/`，文字在 `i18n/zh.ts` 和 `en.ts`（两份都要加），
  设置 `/settings/profile`、`/settings/notifications`、`/settings/appearance`、`/settings/about`（`settings/SettingsPage.tsx`，电脑上点竖栏最下面自己的头像进 `/settings`，四块排成 2×2 在同一页（`SettingsOverview`，没有中间一栏目录，`/settings/<哪一块>` 滚到那一块；手机上还是一块一页）：个人资料、通知（带免打扰）、外观（主题、语言、字号，`settings/AppearanceSettings.tsx`）、关于（版本和下载 Windows 版）；退出登录只在竖栏最下面（头像上面），设置里不再放第二个；竖栏顺序 聊天、团队、日历、动态、文件，管理员和超级管理员多「管理」（`/admin`，分页员工、部门、团队、空间、贴纸；超级管理员最后多一个「所有公司」`?tab=companies`，2026-12 起「公司」不再单独占竖栏一格，旧地址 `/platform` 跳过去），不在设置里；顶栏只有中间的搜索框（Ctrl K，网页版没有标志；左上角是收起竖栏的按钮，网页版在竖栏最上面，桌面版在标题栏里替换了标志，状态在 `app/railCollapse.ts`）；「新聊天」是聊天列表标题旁的笔；版本号打包时由 `vite.config.ts` 写进 `index.html` 的 `app-version`（不要写进代码：每次部署主文件都会变，用户要重下），`lib/version.ts` 读它，部署经构建参数 `APP_COMMIT` 传提交号），
  聊天在 `/chat`、`/chat/c/:id`（私聊和小群，不属于团队，`team_id` 为空；「我的笔记」是 `type = self` 的聊天，只有自己，V53，`POST /api/chats/self`，还没建时列表里画占位的 `NotesRow`），频道在 `/t/:teamId/c/:id`，日历 `/calendar`，全局搜索 `/search`，管理后台的「团队」页 `admin/TeamsTab.tsx`（电脑上「团队」「空间」都是看板：`admin/TeamDashboard.tsx`、`StorageDashboard.tsx`，团队的数字来自 `/api/admin/teams/{id}/stats`（conversation 的 `TeamStats`）和 `/files`（`DriveService.teamFiles`），管理员不在团队里只给数字）。
  手机外框在 `app/mobile/`（宽度 ≤ 760px 且不是桌面版时 `AppShell` 换成它：顶部栏、底部「聊天 / 工作 / 团队 / 日历 / 动态」，点右上角自己的头像进「更多」`/more`，底部没有那一格），
  `/teams`、`/more` 只在手机外框里有（电脑上跳回 `/chat`）；样式在 `styles/mobile.css`。测试里模拟手机宽度用 `test/media.ts` 的 `stubViewport`。
  PWA 的 PNG 图标、安卓 App 的启动图标（`mipmap-*`）和启动画面（`drawable*/splash.png`）都由 `frontend/scripts/make-icons.mjs` 从 `favicon.svg` 生成。
  显示一个人的头像用 `chat/PersonAvatar.tsx`（角上自带在线状态，用户要求所有人的头像都带），不要直接用 `ui/Avatar`（留给团队、群图标）。
  表情显示成自己的图片（iPhone、iPad 除外，用系统自带的，`chat/nativeEmoji.ts`，用户 2026-12-25 定的；别的设备都一样）：`public/emoji/noto/<码位>.webp` 和清单 `chat/emojiImages.ts` 由 `scripts/make-noto-emoji.mjs` 从谷歌 Noto 3D 生成（用法在脚本开头；换图案要连文件夹名一起换，不然浏览器里存着旧的）；
  表情面板分块画（`chat/emojiRows.ts`）；我刚点的表情回应先盖在消息上（`chat/myReactions.ts`），要看一条消息现在的回应用 `useShownMessage`。
  界面里显示表情用 `chat/EmojiImg.tsx` 的 `Emoji` / `EmojiText`，不要直接写表情字符。测试里看表情文字用 `test/emojiText.ts` 的 `seenText`。
  鼠标还是手指，看这一次点的是什么（`lib/pointer.ts` 的 `fromMouse`），不看宽窄：电脑上窗口拉窄、网页放大也会换成手机外框，悬停、右键照样要有
  （消息 `chat/MessageItem.tsx`，图片的右键菜单 `chat/imageMenu.tsx`）。报「已读」只走 `chat/reportRead.ts`，没报上去会自己补。
  截图后输入框上方的「刚截的图，要发吗？」：怎么知道截了图在 `chat/useShotSuggestions.ts`（浏览器、桌面版听剪贴板变化，安卓 App 看相册），画在 `chat/PasteCopiedImage.tsx`；
  自己往剪贴板放图片只走 `snip/imageClipboard.ts`，不然会被当成刚截的图来问。
  聊天背景（设置 → 外观，办公涂鸦、星空两套图案，或自己上传的图片：`WallpaperService`、`users.wallpaper_key` V79，前端 `settings/WallpaperCards.tsx`）：`lib/wallpaper.ts`，存在账号里（`users.wallpaper` V77、V78，没选过是 NULL，用 `doodle`），样子和「有图案时字要看得清」在 `styles/wallpaper.css`，
  图案由 `scripts/make-wallpapers.mjs` 画（自己画的，不用 WhatsApp 的；办公涂鸦的图案和位置在 `scripts/wallpaper/`，加了图案先跑 `pack-doodles.mjs`）；聊天里新加直接写在背景上的字，三种都要看：有图案、自己的图片、`none`。
  样式在 `styles/`（`app.css` 外框和团队页，`chat.css` 聊天，`controls.css` 通用控件）。
- 桌面版外壳：`desktop/src/main.ts`（托盘、通知、角标、自动更新），网页能调的接口在 `preload.ts`。
  Mac 版（ADR-0033）同一套代码按 `IS_MAC` 分：ad-hoc 签名不公证、在 GitHub Actions「Desktop (Mac)」上打 universal dmg，
  只提示更新（`/desktop/mac/latest-mac.json`，`src/macUpdate.ts`）；preload 在 Mac 上不给 `setTitleBarTheme`、开机后台运行。
  Mac 截图（ADR-0034，⌥A）：同一套框选页面，截屏、找窗口、框网页、提取文字由 `native/mac/snap.swift` 编的 `chat-snap` 做，只能在 GitHub 的 Mac 机器上编和自检，真用要在真 Mac 上试。
  下载列表（0.8.0 起）：外壳 `downloadBook.ts` 记着，前端 `desktop/DownloadsButton.tsx`、`FileDownload.tsx`；聊天里新加的文件下载键用 `FileDownload`，才有进度和「已下载」。
- 安卓 App 外壳（ADR-0020）：`mobile/`，Capacitor 打开线上网页。原生代码在 `mobile/android/app/src/main/java/app/chat/mobile/`
  （`ChatShellPlugin.java` 是网页能调的接口，网页那边 `frontend/src/native/bridge.ts`，两边一起改；`push/`、`lock/`、`share/`、`call/`、`update/`；
  别的 App 复制的图片 `clip/ClipboardImage.java`（0.13.0，先只看剪贴板说明、点了才读，网页 `native/clipboardImage.ts` 和输入框上方的 `chat/PasteCopiedImage.tsx`；模拟器上测要用 `-no-window` 开，不然电脑的剪贴板会把图片盖掉）；
  看视频全屏 `video/VideoFullscreen.java`（Capacitor 自带的 WebChromeClient 一请求全屏就退回去，由 `CaptureChromeClient` 交给它；横拍的转横屏，网页那边全屏时 `useMediaQuery` 不跟着宽窄换外框）；
  0.5.0 起相册面板 `gallery/GallerySheet.java` 和通话画面 `call/live/`（Kotlin，LiveKit 安卓 SDK）是原生画的，ADR-0030，网页那边 `native/gallerySheet.ts`、`calls/NativeCall.tsx`；0.11.0 起相册面板的「相机」格（0.11.1 前是「拍照」「录像」两格）打开原生相机 `camera/live/`（Kotlin，CameraX，照网页 `chat/CameraDialog.tsx` 画，两边一起改；规则在 `CameraRules.java`，视频消息经 `NoteMaker` 裁成 480×480，经面板交给网页时带 `round`），
  不依赖安卓的逻辑有 JUnit 测试（`npm run android:test`）。网页里只在 App 才有的东西在 `frontend/src/native/`。
  原生推送后端在 notification 模块（`NativePushSender` → 每家一个 `NativePushGateway`，ADR-0021），表 `native_push_devices`。
- 消息同步：`chat/messageStore.ts`（按 id 合并、updatedSeq 大的赢）和 `chat/sync.ts`（拉取、补拉、发送队列）。
  内存里的消息从最早一条到最新一条中间不能缺：推送、补拉、自己操作带回来的放进列表都走 `mergeRecent`（比最早一条还早的不放），不要直接 `merge`；离开会话 `trimOlder` 只留最新 50 条。
  没发出去的消息（`pending`）由 `chat/outbox.ts` 存在 localStorage（`chat:outbox`，记着是谁的），刷新后放回来、用原来的 clientMsgId 接着发；
  断开连接时 `useRealtime` 只清拉下来的消息（`resetMessages`），没发的只在退出登录（`forgetOutbox`）或换人登录时丢。
  本地缓存 `chat/localCache.ts`（IndexedDB `chat-cache`）：会话列表那几个查询和最近 30 个会话的最新 50 条，打开时先显示、再从 `syncSeq` 补拉（`sync.ts` 的 `fromCache`）；
  「我是谁」本机有时守卫不显示「连不上服务器」（断网能看）；退出登录、被服务器请出去（「我是谁」变 null）`clearLocalCache`，换人 `keepLocalCacheFor` 全丢。存什么、什么时候清见 ADR-0036。

## 写代码的规矩

- 前端风格：不写分号、单引号、一行 120–130 字左右。不要跑 prettier（不是项目工具，会改乱格式）。
- 注释和界面文字用中文，大白话；英文文案同步写。
- 不把消息内容写进日志（ADR-0011）。不是成员一律 404，是成员但权限不够 403（ADR-0010）。
- 拍照、录像、视频消息：发出去的必须和拍的时候屏幕上看到的一模一样（用户的规矩）。前置摄像头取景是左右翻的（像照镜子），所以照片、视频、视频消息也都翻过来再存（`snapshot(…, mirror)`、`ZoomFeed.mirror`，前置时一定走 canvas）；放大、裁圆也一样，看到哪块就存哪块。新加拍摄方式（包括安卓原生）照这条做，并在手机上对比取景和发出去的。
- 改接口或事件，同一个提交里改 openapi / events.md；改了用户看得到的行为，在 CHANGELOG「未发布」记一条。

## 检查

```powershell
cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run
cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e   # 需要 Docker 服务和后端在跑；GitHub 上每天半夜由 .github/workflows/e2e.yml 用正式构建跑一次全部（Actions 页「E2E」也能手动跑）。`local-cache` 的断网打开只在正式构建上跑（`npx vite build` 后 `vite preview`，设 `E2E_BASE_URL`），开发服务器上会跳过
cd backend; ./gradlew test                                       # 约 1 分钟
cd mobile; npm run android:test                                  # 安卓外壳的单元测试
```

## 踩过的坑

- 测通话：用 `http://localhost:5173`（局域网 IP 不是安全上下文，拿不到麦克风和摄像头），先 `docker compose -f deploy/compose.dev.yml up -d livekit`，
  后端用默认配置（开发密钥 `devkey` / `secret`）。两个人要两个浏览器配置（或一个普通窗口加一个无痕窗口），各登录一个账号；webhook 要从容器连回本机 8080。
- 用户在局域网 IP（`http://192.168.50.17:5173`，2026-12 起的新电脑；旧电脑是 `.197`）上测试，不是安全上下文：没有 `navigator.clipboard`、
  没有 `crypto.randomUUID`，都要有退路。复制要在打开的 `<dialog>` 里做（`lib/clipboard.ts`），模态框外面拿不到焦点。
- 后端启动时设 `PUBLIC_URL=http://192.168.50.17:5173`，否则邮件里的设密码链接是 localhost，别的设备打不开。
  改了 Flyway 脚本或后端代码要重启 bootRun（先停 8080 端口上的进程）。
- localStorage 和 Cookie 按地址分开：localhost、127.0.0.1、局域网 IP 是三个互不相干的登录。
- 页面显示「连不上服务器」，或者已登录的浏览器一直转圈、没登录的却正常：多半是 Docker Desktop 停了（Postgres、Redis 在里面）。
  `docker info` 看一下，开 Docker Desktop 后 `docker compose -f deploy/compose.dev.yml up -d`，Redis 回来后后端要几秒才重新连上。
- 邮件限流：忘记密码按 IP 每小时 30 次；管理员添加员工、重发临时密码的邮件只按收件人算（每小时 5 封），e2e 每个新账号一封。返回 429 时清 Redis 里的 `chat:limit:mail:*`。设密码链接打不开的次数也按 IP 限（每小时失败 30 次，成功不算），429 时清 `chat:limit:link:ip:*`；
  开发时经 Vite 代理，所有客户端在后端看来都是 `::1`，共用一个桶。
- e2e 里建团队走 `frontend/e2e/helpers.ts` 的 `adminCreatesTeam(request, 名字, 成员 id, 负责人 id)`（管理员接口，没有邀请链接了），
  `newEmployee` 返回的 `id` 就是成员 id；找同事聊天用 `startChatThroughUi`（点「新聊天」按邮箱选人）；输入框选文件用 `openFilePicker`（回形针先出菜单）。
- e2e 在 Windows 上用系统 Edge（`channel: 'msedge'`），不用下载浏览器。
- 原生 `<dialog>` + `showModal()` 做弹窗（`ui/Dialog.tsx`），自带焦点限制和 Esc。
- 浏览器推送（service worker、Notification）只在 https 或 localhost 下有，局域网 IP 上测不了，通知设置会显示原因。
  要测推送用 `http://localhost:5173`。VAPID 密钥没设环境变量时自动生成在 `backend/data/vapid.properties`，
  删了它所有设备要重新打开通知。上传的文件在 `backend/data/files/`。
- 开发时 vite-plugin-pwa 也生成 service worker（`frontend/dev-dist/`，不提交）。页面行为怪、像是旧代码时，
  先在开发者工具 Application → Service Workers 里注销再刷新。
- Vite 偶尔没发现用脚本改过的文件，页面还是旧的：`touch` 一下那个文件。
- Bash 的 heredoc 会吃掉反斜杠：要写含 `\` 的代码（正则、Java 字符串）用 Write 工具。
- 听 `@TransactionalEventListener` 时原来的数据库连接还没还（连接池一共 10 个）：不要在里面用 `REQUIRES_NEW` 另开事务，十来个请求同时来就会互相等满 30 秒、整个后端卡死。
  要写库就交给后台线程，像 `ActivityRecorder`（一条线程按顺序写；测试里看动态之前先 `settle()` 或 `ActivitySettled.await`），`ActivityConnectionsTests` 守着这一条。
- 后端测试用 `RecordingPushGateway` 代替真的推送服务，endpoint 里带 `gone` 的模拟订阅失效。
- 桌面版（`desktop/`）：`CHAT_DESKTOP_DEBUG=1 npm run dev` 在终端打印外壳收到的未读数和通知；加 `--remote-debugging-port=9223`
  可以用 CDP 在页面里执行代码。Electron 的 Cookie 和浏览器分开，要在窗口里重新登录。开发版数据在 `%APPDATA%\chat-desktop-dev`，
  和安装版分开（共用时安装版开着，开发版拿不到单实例锁会直接退出）。桌面版的通知来自 WebSocket 的
  `notification` 事件（服务器按推送规则算好），不是浏览器推送。改了 `preload.ts` 要同步改 `frontend/src/desktop/bridge.ts`。
- 浏览器里有的接口，桌面版里不一定管用，假外壳测不出来，出安装包前在真的 Electron 里试一次。例子：`clipboardchange`（「刚截的图，要发吗？」靠它）
  在 Electron 45.6 里接口在，但外壳没碰过剪贴板就一次都不来，所以启动时先碰一次（`desktop/src/main.ts` 的 `wakeClipboardNotices`，别删）。
- 用 Python 改文件时，Windows 上 `open(p, 'w')` 会把换行写成 CRLF；有的文件本来就是 CRLF，按 `\n` 找不到原文。
  用 `newline=''` 读写，或者直接用 Edit 工具。
- 开发库 2026-12-04 按用户要求清空过，种子账号陈晨、王芳已经不存在。用户没要求时不要跑 `deploy/dev/seed-accounts.mjs`
  （空库上跑会重新建这两个账号）。以后他们回来了，测试时也不要用他们发消息、改设置：那是用户自己的测试数据。要发消息就让 e2e 新建账号（`newEmployee`）。
  清库前的备份在 `backend/data/backups/`（已被 .gitignore），清库步骤见 `docs/runbook.md`「清空开发数据」。
- 公司和账号（ADR-0025 多家公司，取代 ADR-0018 的「只有一家公司」）：同一个库按 `company_id` 隔开，邮箱加密码登录，一个邮箱只属于一家公司（全局唯一），没有公司 ID 和用户名。
  别的模块找人只经过 `UserDirectory` 带「谁在看」的方法（`colleagueIds`、`colleaguesAmong`、`searchColleagues`、`sameCompany`），新代码按人查东西也要这样，别家公司的 id 一律 404。
  两种管理员：公司管理员（接口角色值还叫 `superadmin`，界面「管理员」，`/admin` 只管自己公司）；超级管理员（`users.platform_admin`、`Me.platformAdmin`，界面「超级管理员」），
  在管理后台的「所有公司」分页 `/admin?tab=companies`（`platform/PlatformPage.tsx` 的 `CompaniesTab`，电脑上名单加详情、`&company=<id>` 选中一家；手机上点一家进 `/platform/c/:companyId`：管理员名单、加管理员、取消管理员、重发临时密码、停用和永久删除）（`api/platform`、`frontend/src/platform/`，接口 `/api/platform/**` 由 `PlatformGate` 挡着）开公司（服务器填了 AIOS 时只能给 AIOS 的集团或公司「开通 chat」，`platform/aiosGroups.ts`、`CompanyAios.tsx`，ADR-0042）、停用 / 恢复公司（停用了的能永久删除，各模块听 `UserEvents.CompanyDeleting` 删自己的数据）、给各家公司加管理员，看不到员工和聊天。
  新人不能自己申请（ADR-0024，`/join` 跳登录页）：管理员在员工页添加（显示名称、邮箱、电话、部门），邮件里是临时密码（72 小时），
  用它登录的会话被 `PasswordChangeGate` 挡着，先在 `/change-password` 换成自己的密码（`POST /api/me/password/initial`）。新公司的管理员也这样进来。
  设密码链接（72 小时、只能用一次，打开不算用掉，提交才算）只给没有密码的老账号和第一个管理员。开发邮件进 Mailpit，
  e2e 从那里读临时密码（`tempPasswordFromMail`）。后端第一次启动自动建 kunzz 里的管理员 `admin@chat.test`，它也是超级管理员，
  密码在 `backend/data/dev-admin.properties`（删了重启会重新生成，不要写进任何地方）；e2e 和种子脚本靠它登录。
  `username`、`users.job_title`（职位已去掉）、`users.share_read_receipts`（已读回执开关 2026-12-18 去掉了，人人都有回执）、`conversation_members.hidden_read_from`（V87，「显示为离线」藏已读，2026-12-30 撤掉了）还在库里但不用了，不要再用它们。
  e2e 的新人都在 kunzz 里，每次跑会留下几个 e2e 的账号；`platformCreatesCompany` 开的 e2e 公司也留着（要清可以在管理后台「所有公司」里停用后永久删除）。开发库里旧的 `dev` 等公司 V46 停用了，是测试数据，不用管。
  正式环境要设 `PLATFORM_ADMIN_EMAIL`、`PLATFORM_ADMIN_NAME`（只在 kunzz 没有管理员、或者哪里都没有超级管理员时用，也是被锁在外面时的恢复办法）和 `prod` 配置，发信 SMTP 见 `docs/runbook.md`。
- 冲刺 5 之后桌面版的 `npm run dist` 第一次会从 GitHub 下载 NSIS 等打包工具（已经下载过，在 electron-builder 的缓存里）。
  打包输出在 `desktop/release/`，不要改回 `dist/`（TypeScript 输出在那里，会把整个 Electron 再打进安装包）。
  本机测自动更新的步骤见 `desktop/README.md`；测试用的第二个版本输出到 `release/next`，别新建 release 以外的文件夹（不在 .gitignore 里）。
- 服务器（chat.kunzzgroup.com）和别的服务共用一台 VPS：80/443 是 Hostinger 的 Traefik，聊天室用 `deploy/compose.traefik.yml` 挂在它后面。
  本机 `ssh chat-vps` 登录（deploy 用户，sudo 要密码，让用户自己输）。服务器上 compose 命令在 `/opt/chat/deploy` 里不写 `-f`（看 `.env` 的 `COMPOSE_FILE`）；
  仓库由部署脚本切到每次的提交，不要在服务器上 `git pull`。不碰别的容器、nginx、Traefik。`.env` 里的值不要打到屏幕上。
- 开发版和安装版的 AppUserModelID 不同（`app.chat.desktop.dev` / `app.chat.desktop`）：Electron 发通知时会自动建开始菜单快捷方式，
  共用一个 id 会让装好的 Chat 在任务栏上显示成 Electron。
- 头像照片存在 `backend/data/avatars/`（`chat.avatars.root`，环境变量 `CHAT_AVATARS_ROOT`，测试里 `build/test-avatars`），
  上传的文件在旁边的 `backend/data/files/`。图片处理（认文件头、缩放、去元数据）在 `shared/image/Images.java`：identity（头像）和 file（缩略图）都用，
  放在 file 里会让 identity 依赖 file、模块成环（file 经 team 已经依赖 identity），`ModularityTests` 过不了。正式环境头像在文件卷的 `avatars` 子目录，跟着文件一起备份，见 runbook。
- 安卓 App（`mobile/`，用法见 `mobile/README.md`）：
  - 开发版打开的网站是 `cap sync` 时的 `CHAT_APP_URL`（模拟器里 `http://10.0.2.2:5173`，真手机用局域网 IP）；`npm run dist` 会改回正式网站，之后测开发版要再同步一次。
    Git Bash 里用 adb 先 `export MSYS_NO_PATHCONV=1`（不然 `/sdcard` 这类路径被改写）。看 WebView 的控制台用 `chrome://inspect`。
  - 安卓 SDK 是在 Claude 应用里装的，Windows 把它转到了 `C:\Users\User\AppData\Local\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\Android\Sdk`：
    Claude 应用里看得到 `AppData\Local\Android\Sdk`，用户自己的终端看不到。`mobile/android/local.properties` 要写真实路径。
    Claude 应用面板里的终端也被转过，打正式包（要用户输密钥密码）让用户开普通的 Windows PowerShell，用 `npm.cmd run dist`
    （这台电脑不让运行 `npm.ps1`）。PowerShell 5.1 没有 `Read-Host -MaskInput`，会把密码明文显示出来。
  - Capacitor 9 在页面加载前注入桥接，网站的 CSP 不用放宽；哪天桥接失效（`window.Capacitor` 没有），按设计文档「审阅后补充」里的退路顺序试，不要整站加 `'unsafe-inline'`。
  - 不提交：`mobile/android/app/google-services.json`、`mobile/android/hms.properties`、签名密钥、`mobile/release/`。没有前两个 App 照常编译、能用，只是没有推送。
  - 签名密钥由用户保管在仓库外面（丢了所有人要卸载重装），密码只在打包时的环境变量里，不要写进任何文件、不要问用户要。
  - 华为推送 SDK 固定在 6.12.0.300（6.13 依赖的包不在华为公开仓库）；正式版开了 R8，华为 SDK 要 `proguard-rules.pro` 里的保留规则。
    华为推送的到达和点开跳转只能在华为真机或华为云测上验证，模拟器上测不了。
  - 相册面板 `GallerySheet` 的格子（GridView）改高度只改原来 LayoutParams 的 `height`，不要 `setLayoutParams(new …)`：
    GridView 量尺寸时先拿过第一格，换掉 LayoutParams 会冲掉它的标记，第一格画出来了却没挂进窗口，点了没反应（0.10.1–0.11.0 的「拍照点不到」）。
    测这类问题用开了 R8 的正式版（`assembleDevRelease`，调试密钥签名），`uiautomator dump` 看那一格在不在 GridView 下面。
  - 原生通话画面 `NativeCallActivity`：有人开始、停止说话就会重画，没变的东西不要再设（`setScalingType`、`bringToFront`、换 `foreground` 都会让整个窗口重新排版），
    LiveKit 要等 2 秒没有排版才告诉服务器画面多大，一直排版对方的视频就出不来。也不要在排版回调（`OnLayoutChange`）里加控件，大小会是 0，先 `post`。
  - 自己装的安装包会被 Google Play 保护机制拦一下（建议扫描），测自己更新时选「更多详情 → 不扫描直接安装」要验证一次锁屏密码。

## 和用户合作

- 用户说中文，回复用中文。
- 出桌面版或安卓安装包时，先按 `docs/runbook.md`「安装包的版本号怎么定」看这次改动加哪一段（大版本.功能.修复），把建议的版本号和理由告诉用户再改。
- 只在用户要求时提交；提交信息结尾加 `Co-Authored-By`。不要提交 `.vscode/settings.json`（用户自己的编辑器设置）。
- 种子账号的密码在 `deploy/dev/seed-accounts.mjs` 顶部，dev 管理员的密码在 `backend/data/dev-admin.properties`，回复里都不要写出来，指向这些文件。
