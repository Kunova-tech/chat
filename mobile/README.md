# Chat 手机 App（外壳：安卓、iPhone）

用 Capacitor 包的安卓 App：打开时从服务器加载网页版（不把网页打进安装包），外壳只管网页做不到的事：
推送（谷歌 FCM、华为 Push Kit）、打开时验证身份、从别的 App 分享进来、点聊天室的链接进 App、来电界面、自己更新。
网页那边的接口在 `frontend/src/native/bridge.ts`，外壳这边在 `android/app/src/main/java/app/chat/mobile/ChatShellPlugin.java`，两边一起改。
为什么这样做见 `docs/adr/` 的 0020、0021 和 `docs/superpowers/specs/2026-12-06-android-app-shell-design.md`。iPhone 以后加。

## 两个版本

| | 正式版 | 开发版 |
|---|---|---|
| 包名 | `app.chat.mobile` | `app.chat.mobile.dev`（「Chat 开发版」，两个能同时装） |
| 打开的网站 | `https://chat.kunzzgroup.com` | 打包前 `cap sync` 时设的 `CHAT_APP_URL`（只有它允许 http） |
| 打包 | `npm run dist`（签名，见 `docs/runbook.md`「发布安卓新版本」） | `gradlew assembleDevDebug`（调试签名） |

版本号只在 `package.json` 里改：versionName 就是它，versionCode = 主 × 10000 + 次 × 100 + 补丁（0.2.1 → 201）。

## 开发

要装 JDK 21 以上和 Android SDK（Android Studio 自带，或者只装命令行工具），`ANDROID_HOME` 指到 SDK。

```powershell
cd mobile; npm install
$env:CHAT_APP_URL = 'http://10.0.2.2:5173'; npx cap sync android   # 模拟器里 10.0.2.2 是这台电脑；真手机用局域网 IP
cd android; ./gradlew.bat assembleDevDebug
adb install -r app/build/outputs/apk/dev/debug/app-dev-debug.apk
```

- 先在 `frontend/` 里 `npm run dev:lan` 开 Vite，后端照常跑。开发版的登录和浏览器是分开的，要在 App 里重新登录。
- `npm run dist` 会用正式网站重新 `cap sync`，之后测开发版要再按上面同步一次（`android/app/src/main/assets/capacitor.config.json` 两个版本共用）。
- 看网页的控制台：电脑上的 Chrome / Edge 打开 `chrome://inspect`，开发版的 WebView 会列在里面。
- 「个人资料」最下面的「开发版工具」能模拟来电（只在开发版里有）。
- 测通话：麦克风、摄像头只在安全地址上能用，`http://10.0.2.2:5173`、`http://局域网IP:5173` 都不算，App 里点通话会提示改用 https。
  本地测要让 App 里的网页也在 `localhost` 上：用 USB 连真手机或开模拟器，`adb reverse` 把手机上的端口转到这台电脑，
  再按 `http://localhost:5173` 同步一次（Git Bash 里先 `export MSYS_NO_PATHCONV=1`）：

  ```powershell
  adb reverse tcp:5173 tcp:5173      # 网页（Vite）
  adb reverse tcp:7880 tcp:7880      # LiveKit 信令
  adb reverse tcp:7881 tcp:7881      # LiveKit 音视频（TCP）。UDP 转不了，音视频走 7881 的 TCP
  $env:CHAT_APP_URL = 'http://localhost:5173'; npx cap sync android
  ```

  这样 `deploy/livekit.dev.yaml` 的 `node_ip: 127.0.0.1` 不用改（手机上的 127.0.0.1:7881 被转到电脑上）。
  不用 USB 的话（手机经 Wi-Fi 连电脑）只能测正式网站：开发用的 LiveKit 要把 `node_ip` 改成电脑的局域网 IP、
  `docker compose -f deploy/compose.dev.yml restart livekit`，而网页本身还是不安全的地址，麦克风照样打不开，所以不推荐。
  `node_ip` 改了不要提交（每台电脑的 IP 不一样），测完改回 `127.0.0.1` 再重启 livekit。
- 来电的系统界面只在 App 在后台或锁屏时弹（前台时网页自己响铃）。冷启动 App 点「接听」：外壳先让网页跳到那个聊天，再发 `call` 事件，网页只 join 一次。
- 测自己更新：在 `frontend/public/android/` 放一个版本号更高的开发版安装包和 `latest.json`（格式见 `scripts/release.mjs`），
  冷启动开发版就会问要不要更新；测完删掉这个目录（不要提交）。
- 拍照、录像（0.8.1 起是「+」相册面板的前两格；旧版是输入框的相机按钮 →「拍照 / 录像」）用系统相机，外壳先在相册 `DCIM/Chat` 建好文件再让相机写进去（`camera/CaptureChromeClient.java`）。
  模拟器的相机能用但画面是假的；录像要在真手机上试：录完看相册的 Chat 文件夹里有没有原视频，取消时不留空文件。
- 相册面板（输入框的「+」，`gallery/MediaGallery.java`，网页 `frontend/src/chat/GalleryPanel.tsx`）：外壳从 MediaStore 读照片和视频，
  缩略图和原文件都以 base64 交给网页（原文件按 512 KB 一段读，和分享进来的文件一样）。第一次打开要照片权限：13 起是「照片和视频」，
  14 起可以「只允许选定的照片」（面板上有「选更多」再选），12 和以前是读存储。拒绝两次后系统不再弹窗，面板上的按钮改成去系统设置。
  模拟器里先用相机拍几张或 `adb push` 几张图到 `/sdcard/Pictures` 再测（Git Bash 先 `export MSYS_NO_PATHCONV=1`）。
  0.8.2 之前 `readGalleryFile`、`readSharedFile` 的 offset 总被当成 0（Capacitor 的 `getLong` 不认 Integer，整数参数用 `ChatShellPlugin.longArg`），
  网页对没有 `readOffsets` 的旧 App 不用相册面板。0.8.2 起面板里点照片本身是看大图（网页的看图、编辑、发送），点右上角的圈是选上。
- 返回键：外壳把它交给网页（`backButton` 事件），网页没在听时（还没加载好、连不上服务器的页面）WebView 后退，退不了放到后台。
  网页这边先关菜单、再关弹窗、再回上一级（`frontend/src/native/useAndroidBack.ts`），到「聊天」首页放到后台。

## 测试

```powershell
cd mobile; npm run android:test     # 外壳里不依赖安卓的逻辑（JUnit，在电脑上跑）
```

## 不提交的文件

- `android/app/google-services.json`（Firebase）、`android/hms.properties`（华为 App ID）：怎么拿见 `docs/runbook.md`「安卓 App 的推送」。
  没有它们 App 照常能用，只是收不到推送。
- 签名密钥（`*.keystore`）放在仓库外面，密码只在打包时的环境变量里，见 `docs/runbook.md`「安卓签名密钥」。
- `release/`（打包输出）、`www/`（`cap sync` 时由 `capacitor.config.ts` 生成的「连不上服务器」页）。

## iPhone 版（ADR-0031）

`ios/` 是 Capacitor 生成的 Xcode 项目，外壳自己的代码在 `ios/App/App/Shell/`（Swift）：

- `ChatShellPlugin.swift`：网页能调的接口，名字和安卓一样（网页那边 `frontend/src/native/bridge.ts`），只有一部分方法。
- `CallCenter.swift`：来电。PushKit 的 VoIP 推送一到就报给 CallKit（系统来电界面）；接听交给网页，拒绝由 `CallDecline.swift` 直接告诉后端。
- `PushCenter.swift`：普通推送（新消息通知、已读清通知、取消来电）。
- `ShellLog.swift`：外壳日志，「更多 → 导出 App 日志」导出。没有 Mac 调试，出问题先看它。
- 铃声在 `ios/App/App/Sounds/`，从 `frontend/public/sounds/` 拷来的（`call-*.wav`、`silence.wav`），改了那边的铃声要一起拷。

没有 Mac：在 GitHub 的 macOS 机器上编译和打包（`.github/workflows/ios.yml`）。改了 `mobile/` 推上去就会编译一次；
要发 TestFlight，在 Actions → iOS → Run workflow 勾上 upload。新加 Swift 文件要登记进 `ios/App/App.xcodeproj/project.pbxproj`
（文件引用、所在的组、Sources 编译阶段），不然不会编进去。Windows 上也能 `npm run sync:ios`（生成配置），只是编译不了。

第一次准备（苹果开发者账号、证书、推送密钥、GitHub Secrets）和发新版见 `docs/runbook.md`「iPhone App」。
