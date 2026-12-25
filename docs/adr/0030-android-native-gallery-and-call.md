# ADR-0030：安卓 App 的相册面板和通话画面改成原生画

- 状态：已接受
- 日期：2026-12-11
- 修改 [ADR-0020](0020-android-app-shell.md) 的「原生画面只有几个」

## 决定

安卓 App（0.5.0 起）有两块界面不再由网页画，改由外壳原生画：

- **相册面板**（输入框「+」）：`gallery/GallerySheet.java`。缩略图原生直接画（以前转成 base64 交给网页画，照片一多就卡）。
  选好以后只把每一项的 id、名字、大小交给网页（`gallerySheet` 事件），网页照旧用 `readGalleryFile` 一段一段读原文件、放进附件，
  上传和发送队列都不用改；读的时候面板显示「正在准备 37%」，读完网页让它关掉（`gallerySheetDone`）。
  「拍照」「文件」也由外壳直接开系统相机、选文件界面：原生面板上点的不算网页里的用户点击，网页开不了 `<input type=file>`。
  拍的、选的文件先登记一个 id（`PickedFiles`，p1、p2…），网页按同样的办法读。网页那边是 `frontend/src/native/gallerySheet.ts`。
- **通话画面**：`call/live/`（Kotlin），用 LiveKit 的安卓 SDK（`io.livekit:livekit-android`）连自己搭的 LiveKit（ADR-0022）。
  排法和网页 `CallView` 一样（一对一对方大、自己小；三人以上网格，最多 9 个画面；有人共享屏幕时屏幕占主位置），
  按钮有静音、摄像头、切换摄像头、听筒 / 扩音、挂断；「缩小」和离开 App 时变成系统的**画中画小窗**，可以一边看聊天一边通话。
  进、出通话还是网页管（`callStore` 的 join、leave、rejoin，服务器的通话状态只有一个地方动）：
  网页拿到入场券后经 `openNativeCall` 交给外壳，外壳的事（自己挂断、要新入场券、房间里有谁、连上了）经 `nativeCall` 事件回来，
  网页查好名字、头像、部门用 `updateNativeCall` 告诉外壳。对方挂断、通话结束由网页听到 `call.ended` 后 `closeNativeCall`。
  网页那边只在顶上显示一条「通话中 · 03:12」，点它 `showNativeCall` 回到原生画面。网页那边是 `frontend/src/calls/NativeCall.tsx`。
- **大文件由外壳自己上传**（0.6.0 起，`upload/ShellUpload.java`，`getInfo` 的 `nativeUpload`）：相册面板里选的、分享进来的文件超过 8 MB 时网页不读，
  先 `POST /api/uploads` 开一个分片上传（ADR-0008），把 uploadId 交给外壳的 `uploadFile`；外壳从手机存储一边读一边 PUT，块大小、重试和续传规则和网页 `api/uploads.ts` 一样，
  用 WebView 的 Cookie 和防伪令牌，只往外壳打开的网站传（地址不由网页给，uploadId 必须是 uuid）。进度经 `upload` 事件回来，传完网页拿 uploadId 发到会话。
  这样 2 GB 的视频也不用整个经过桥、放进 WebView 内存（以前读进网页，100 MB 以上就容易撑爆）。网页那边是 `frontend/src/native/shellUpload.ts`；
  这种附件刷新页面后不保留（文件不在网页里）。分享进来的文件缓存在 `finishShare` 后也先留着，下次分享时再清，传失败可以重传。
- **外壳传的大视频先在手机上压**（0.7.0 起，`compress/VideoCompressor.java`，`getInfo` 的 `nativeCompress`）：网页压视频（`chat/videoCompress.ts`，WebCodecs）
  够不着外壳那边的文件，所以由外壳用 AndroidX Media3 Transformer（系统的硬件编解码器，正式版 APK 大约多 0.6 MB）压，规矩和网页一样（`compress/CompressRules.java`，有 JUnit 测试）：
  超过 8 MB、分辨率超过 720p 或码率高、估算能省两成以上才压；压成长边 1280（按短边缩，竖拍的还是竖的）、约 2.5 Mbps 的 H.264 MP4，帧率最多 30，
  声音是 AAC 的原样拷、别的转成 AAC，HDR 转成普通的 SDR；最多等视频长度的 3 倍（至少 1 分钟），出错、格式不支持、太慢、压完不小两成都照原文件传。
  网页 `compressVideo({ source, id, job, name, type, size })`，进度经 `compress` 事件（`job`、0–1），`cancelCompress({ job })` 停；
  压好的文件在缓存的 `compressed` 文件夹，返回 `source: 'compressed'` 和新 id，照常用 `uploadFile` 传，发出去、移除后网页 `discardCompressed` 删掉，
  没删掉的（刷新、App 被关）下次打开 App 时删。和网页压的排在同一个队里，一次只压一个。网页那边是 `frontend/src/native/shellCompress.ts`。
- **旧外壳和浏览器照旧**：网页先看 `getInfo` 里有没有 `gallerySheet`、`nativeCall`，没有就用网页画的面板和通话界面。

## 原因

这两块是手机上最常用、最吃性能的界面：几百张缩略图在 WebView 里滑动掉帧；WebView 里的通话到了后台、锁屏会被系统限制，
视频解码比原生慢，也做不了画中画。其他界面（聊天、团队、日历、文件）留在网页，一套代码三端通用的好处不丢。

只换这两块、而且网页继续管状态，是为了改动面最小：附件上传、发送队列、通话的 join / leave 和服务器推送都不用动，
原生只负责「画」和「连媒体」，出了问题可以靠 `getInfo` 那两项退回网页版。

## 代价

- 安装包变大：LiveKit / WebRTC 的原生库每种 CPU 架构十几 MB，正式版只带 arm64-v8a 和 armeabi-v7a，从约 2 MB 变成约 25 MB（开发版带全部架构，约 64 MB）。
- 外壳加了 Kotlin（AGP 9 自带 Kotlin 编译，不用另装插件）；通话这块的代码只在安卓上，iPhone 以后要再写一遍。
- 通话画面单独一个任务（画中画要），App 的「打开时验证身份」锁屏不盖它：通话本来就在进行中，挂断以后画面就关了。
- 麦克风、摄像头的权限随时会变（第一次没允许，后来去手机设置里补上），每次回到通话画面都重新看一遍。每个开关分三件事记（`CallSwitch`，有单元测试）：
  想不想开、系统给没给、LiveKit 真的做成了没有（没做成每 3 秒再试）。补了权限麦克风自己打开，自己静音的除外；**拒绝过的摄像头不自己打开**，要再点一下，免得人没准备好就露脸；
  权限框没点就走开的也一样。静音、关摄像头先在手机上停，再告诉服务器：网络不好时一问一答要十几秒，这期间不能还听得到、看得到他。
  麦克风没开成要换一条新的再试（和摄像头一样），不能用 `setMicrophoneEnabled` 那条共用的：服务器收到过、回答却丢了的，同一条它不再回答，每次白等 20 秒。
  换了新的，服务器上还会留着那条旧的（没声音，一直算「开着」），所以别人那边看他有没有静音以最新的那条为准，网页和安卓都是。
  断线太久（十秒左右），LiveKit 会把整条线重建，只把原来开着的接回来；原来静音的那条它会在「重新连上」之后再拿掉一次，所以也要换新的，
  不然刚取消静音就被它拿掉，按钮写着开着，对方听不到。重新连上 10 秒后再核对一次麦克风（`recheckMic`），连着重建两次的它会漏掉。
  已知管不了的：重建完、LiveKit 正在重新发的那一两秒里信令又断，LiveKit 2.32.0 自己不再重连（`RTCEngine.reconnect` 见上一次没做完就不管），要挂断重打。
- 两个人真的通话、画中画、听筒和扩音切换只能在真手机上验证，模拟器只能看排版和按钮。
- 声音走哪儿由 `CallSpeaker` 决定（规则在 `CallOutput`，有单元测试）：有耳机走耳机，没有时视频走扬声器、语音走听筒。LiveKit 自带的切换不认识
  报成 `TYPE_USB_DEVICE` 的耳机，由我们直接告诉系统（安卓 12 起）。模拟器只有扬声器，耳机只能用真手机测。
- 改这两块界面要出新安装包（网页改了不会跟着变）；文字在 `res/values*/chat_strings.xml`，和网页 i18n 的对应文字一起改。
