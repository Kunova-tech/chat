# 桌面版（Windows、Mac）

Electron 外壳，加载线上网页版（ADR-013）。外壳本身只管：托盘常驻、开机自启、原生通知、
任务栏未读数、单实例、点邀请链接唤起、自动更新。Mac 版见下面「Mac 版」（ADR-0033）。

```powershell
npm install
npm run dev     # 加载 http://localhost:5173，先在 frontend 里 npm run dev
npm test        # 链接白名单、邀请链接、跳转地址、角标图片检查等纯函数的测试
npm run dist -- -c.extraMetadata.chatAppUrl=https://你的域名 -c.publish.url=https://你的域名/desktop/
```

`npm run dist` 先用 `npm ls --all` 检查依赖装得全不全，不全就停下（0.1.2 就是依赖目录坏了，打出来的安装包缺模块、一打开就崩）。
报依赖错时先 `npm ci` 重装再打包。

网页通过 `window.chatDesktop` 调用外壳（定义在 `src/preload.ts`，前端类型见
`frontend/src/desktop/bridge.ts`）。开发模式不会写入开机启动项，只有安装版才会。

## 怎么配置

- **网页版地址**：打包时用 `-c.extraMetadata.chatAppUrl=` 写进去（正式版只接受 https）；开发时默认 `http://localhost:5173`；
  环境变量 `CHAT_APP_URL` 可以临时覆盖（比如连 staging、连局域网 IP）。
- **自动更新地址**：`-c.publish.url=`，指向 Caddy 的 `/desktop/`。发版步骤见 `docs/runbook.md`。
- **图标**：`assets/icon.ico`（安装包、exe、窗口、任务栏、托盘）和 `assets/icon.png`（通知）由 `npm run icons`
  从网页版的标志生成（`scripts/make-icons.cjs`，图形和 `frontend/src/ui/Logo.tsx` 一样）。换标志时两边一起改，再跑一次。
  开发模式下任务管理器里还是叫 Electron（跑的是 electron.exe），装好的正式版叫 Chat。
  任务栏图标和右键菜单的名字：Windows 按 AppUserModelID 找开始菜单里的快捷方式，用它的图标和名字；找不到才用 exe 自己的。
  Electron 发通知时会自动建一个指向当前 exe 的快捷方式，所以开发版用 `app.chat.desktop.dev`，不能和安装版的 `app.chat.desktop`
  一样，不然开发时建的 `Electron.lnk` 会让装好的 Chat 也显示成 Electron。开发时显示 Electron 是正常的；
  要看真实效果用 `npm run dist -- --dir` 打出 `release/win-unpacked/Chat.exe` 直接运行。
  打包输出在 `release/`，不能放 `dist/`：`dist/` 是 TypeScript 的输出，整个会被打进安装包（之前这样安装包变成 240 MB）。
- **代码签名**：还没买证书，现在打出来的安装包没签名，安装时 SmartScreen 会提示（点「更多信息 → 仍要运行」），
  McAfee 会把安装包当成威胁隔离（要在 McAfee 的隔离区里恢复，再加进排除的文件）。签名的几种办法见 runbook「发布桌面版新版本」。
  2023 年起新证书的私钥不能再导出成 .pfx，`CSC_LINK`/`CSC_KEY_PASSWORD` 多半用不上；选好证书商（云签名）后再改配置。

## 安装、自启、卸载

- 安装包是一键安装、装在当前用户下（`%LOCALAPPDATA%\Programs\chat-desktop`），不要管理员权限。开始菜单快捷方式
  `Chat.lnk` 带 AppUserModelID `app.chat.desktop`。
- 开机自启：安装版第一次运行时默认打开。用户的选择记在 `%APPDATA%\chat-desktop\.autostart-initialized`（`on`/`off`），
  每次启动对一下：想开着但启动项没指向现在这个 exe（重装到别处、旧启动项指向不存在的文件），就重新写一次。
  Electron 只认路径一样的启动项，旧的读不出来，所以要靠这个文件。
  0.2.0 起开机默认打开窗口（像 Teams），启动项不带参数；选了「开机时在后台运行」的记在 `.autostart-background`（`on`），
  启动项带 `--hidden`，只在托盘。旧版的启动项都带 `--hidden`，升级后第一次运行按新的默认改写（同一个名字 `app.chat.desktop`）。
- 卸载（`installer/uninstall.nsh`）会删掉启动项和 `chatapp://` 协议；用户数据（`%APPDATA%\chat-desktop`）留着。
  自动更新时也会先跑旧版的卸载程序，那时不删（`${isUpdated}`），不然一更新开机自启就没了。

## Mac 版

没有苹果开发者账号（ADR-0033）：App 只做 ad-hoc 签名（`build.mac.identity: "-"`，`hardenedRuntime: false`）、不公证，
打一个 universal 的 dmg（Apple 芯片和 Intel 都能用）。只能在 Mac 上打包，平时用 GitHub Actions 的「Desktop (Mac)」
（`.github/workflows/desktop-mac.yml`，手动运行），发布步骤见 `docs/runbook.md`「发布 Mac 版」。有 Mac 的话本机也能打：

```bash
npm ci
npm run dist:mac -- -c.extraMetadata.chatAppUrl=https://你的域名   # release/Chat-<版本>-mac.dmg 和 latest-mac.json
```

和 Windows 不一样的地方（`src/main.ts` 里按 `IS_MAC` / `SNIP_SUPPORTED` 分）：

- 菜单栏图标（`assets/trayTemplate.png` 和 `@2x`，黑白模板图）代替托盘；未读数是 Dock 图标上的数字；被 @、来电时 Dock 图标跳。
- 有系统的应用菜单（编辑、显示、窗口）：⌘C、⌘V、⌘A、⌘Q 这些快捷键靠它。
- 关掉窗口留在 Dock 和菜单栏里，点 Dock 图标再打开；⌘Q、Dock 菜单「退出」、菜单栏菜单「退出」才退出。
- 用系统的标题栏：preload 在 Mac 上不给 `setTitleBarTheme`，网页画普通的顶栏。网页能从 `chatDesktop.platform`（`'mac'`）知道是 Mac。
- 截图（ADR-0034）：快捷键默认 ⌥A（和 Windows 的 Alt+A 一样，⌥A 就打不出「å」了，可以换）。框选、标注的页面和 Windows 一样；
  截屏、找窗口、框浏览器网页、提取文字由 `native/mac/snap.swift` 编的 `dist/chat-snap` 做（`npm run build` 在 Mac 上用 swiftc 编，
  不是 Mac 或没装 Xcode 命令行工具时跳过；`CHAT_REQUIRE_SNAP=1` 时编不出来就失败）。它和 `windows.exe serve` 一样一直开着（`src/windowHelper.ts`），
  多了 `shot 屏幕号 宽 高 文件 [不截的窗口号…]` 和 `request`；`chat-snap selftest` 不用权限，GitHub 上打包时跑。
  - 「屏幕录制」权限必须有，没有时按快捷键弹说明；「辅助功能」可选，开了才能只框浏览器里的网页。网页设置里显示两个权限、有「打开」按钮。
    没签名，每个新版本系统都当成新的 App，权限多半要重新给（在列表里删掉旧的 Chat 再加）。
  - 框选窗口是不抢焦点的浮动面板（`type: 'panel'`），盖住菜单栏和程序坞、全屏的程序；从剪刀开始时不截 Chat 自己的窗口（不用变透明）。
  - 不像 Windows 一直开着屏幕画面（会一直亮着录屏的图标），按键时现截；macOS 14 以前、小程序不在时用 desktopCapturer（慢）。
  - 长截图只能自己滚（自动滚要辅助功能往别的程序发滚轮，第一版没做）。
- 没有「开机时在后台运行」（Mac 登录项带不了参数），没有 `power.exe`、AppUserModelID、NSIS。
- 不自动更新：每 4 小时读 `/desktop/mac/latest-mac.json`（`scripts/mac-manifest.cjs` 打包时写，`src/macUpdate.ts` 读），
  有新版弹通知、菜单栏菜单里多「下载新版本」，点了用浏览器下载 dmg。electron-updater 在 Mac 上要正式签名，装不上。
- 从 dmg 里直接打开时问一次要不要移到「应用程序」；不在「应用程序」里不写登录项。
- `chatapp://` 链接在 Mac 上走 `open-url` 事件（协议写在 Info.plist 里，来自 `build.protocols`）。
- 要 macOS 13 及以上（Electron 44 起不支持 macOS 12）。
- 麦克风、摄像头的用途说明在 `build.mac.extendInfo`，第一次用时系统问一次。网页要用时外壳先问系统（`src/mediaAccess.ts`），
  系统不给就让网页也收到拒绝，网页才会提示去哪里打开；在系统设置里改了以后要退出 Chat 再打开才生效。
- 图标：`assets/icon.icns`（深色圆角方块上放标志）和菜单栏的模板图由 `npm run icons:mac` 生成，不动 Windows 的 `icon.ico`、`icon.png`。
- 开发：在 Mac 上 `npm run dev` 和 Windows 一样；开发版数据在 `~/Library/Application Support/chat-desktop-dev`。

## 版本号

按 `docs/runbook.md`「安装包的版本号怎么定」（大版本.功能.修复，2026-12-09 定的）：加了新功能升第二段，修问题、提速升第三段。
0.1.7–0.1.15 是定规则之前发的，都只升了第三段，不改。

## 在本机测自动更新

不用服务器：打两个版本，用 Python 起一个静态服务器假装是更新服务器。

```powershell
npm run dist -- -c.publish.url=http://localhost:8099/                       # release/ 里的 0.1.0，装上
npm run dist -- -c.publish.url=http://localhost:8099/ -c.extraMetadata.version=0.1.1 -c.directories.output=release/next
cd release/next; python -m http.server 8099 --bind 127.0.0.1
```

然后用 `CHAT_DESKTOP_DEBUG=1` 启动装好的 Chat.exe，终端会打印 `update: available` → `update: downloaded`，
托盘菜单出现「重启并更新」，网页左下角头像旁边也弹更新卡片（0.7.0 起，`frontend/src/app/UpdateCard.tsx`；更早的外壳和 Mac 是网页自己查清单、给下载链接，`desktop/shellUpdate.ts`），点了以后静默装好新版本并自动打开。
不点也会自己装（0.7.0 起，`src/autoInstall.ts` 判断什么时候，`main.ts` 的 `installWhenQuiet`）：没人在用、网页也说不忙（`setBusyCheck`）才装，窗口照原来的样子回来；
同一个版本只自己试一次（`userData/.update-attempt`），没装成就等人点，免得一直打开又关掉。Windows 关机时外壳收不到退出事件，所以不能指望「退出时装」。

## 文件窗口

0.11.0 起，网页里 `/open/file/…`、`/open/chat/…` 的链接开成自己的窗口（`main.ts` 的 `openFileWindow`，认地址在 `links.ts` 的 `isFileWindowUrl`，ADR-0043）。
这些窗口没有 preload，网页靠 `chatDesktop.fileWindows` 知道外壳会不会开。

## 下载列表

0.8.0 起，网页里的下载都记在 `%APPDATA%\chat-desktop\downloads.json`（`src/downloadBook.ts`，最多 200 条，按账号分开），网页画出来：
按钮和列表 `frontend/src/desktop/DownloadsButton.tsx`，文件卡片上的进度 `FileDownload.tsx`，状态 `downloads.ts`。
卡片靠下载地址认是哪个文件（`/api/files/{id}?download=true`，改过的文件带 `&version=`）。
没下完就退出的，下次打开显示「没下完」，可以重试。开发时要看进度得自己限速：`enableNetworkEmulation` 对下载不管用，在前面放一个慢的代理。

## 截图

全局快捷键默认 Alt+A（和微信一样；托盘菜单里也有「截图」，网页里点剪刀走的也是这条路）：

1. 用 `desktopCapturer` 按真实像素截鼠标所在的那块屏。只有从网页的剪刀开始时（`fromChat`）Chat 窗口先变透明（`setOpacity(0)`，不藏到托盘、任务栏不闪），
   等 180 毫秒再截，截完马上恢复；按快捷键、托盘截的，Chat 窗口照常截进去（常常要截的就是聊天窗口）。
   同时跑 `dist/windows.exe` 列出屏幕上看得见的窗口位置（约 0.1 秒，1.5 秒超时就当没有），换成 DIP（`screen.screenToDipRect`）、
   剪到这块屏上，交给框选窗口：鼠标停在哪个窗口上就高亮它，单击选中（最后一项是整块屏）。
   画面先从 `src/screenFeed.ts` 取：截图快捷键开着时留一个看不见的窗口（`assets/feed.html` / `feed.js`，预加载 `feed-preload.ts`，
   单独的会话 `chat-screen-feed`），按快捷键时用 getUserMedia 现开那块屏的画面，拿到第一帧（RGBA）就关掉，约 0.12 秒。
   0.6.0 及更早是一直开着画面、按键时取最新一帧（约 0.05 秒），但一直开着要多占约 100 MB 内存（每秒 1 帧也一样），2026-12-28 改掉，不要改回去。
   直接读帧（`MediaStreamTrackProcessor`），不用 `<video>` 和 canvas：那样显卡进程会留着约 70 MB。
   每张整屏约 16 MB，网页不会马上还，所以截完闲 10 秒就把这个窗口换成新的；正在换的时候按截图会等它好（最多 0.6 秒）。
   快捷键关掉时窗口也关掉。取不到（刚启动 1–3 秒内、出错）就用 `desktopCapturer` 现截：
   `desktopCapturer` 截一整块屏要 0.5–1 秒（刚启动后第一次 3 秒多），这段时间里框选窗口同时建好、加载好（不显示），
   画面、窗口位置都到了发 `snip:init`、`snip:image`。显示分三步，一出来就是定格的画面，和微信一样没有过渡、不闪：
   页面放好画面回 `snip:drawn` → 外壳把完全透明的窗口显示出来、发 `snip:shown` → 页面画两帧回 `snip:painted` → 再等 60 毫秒变看得见。
   藏过又显示的窗口，页面说画好了屏幕上未必已经换上：快速来回按 30 次录屏，只等页面时 19 次有一帧全黑，
   多等 30 毫秒还有 13 帧，50 毫秒两轮 60 次 0 帧（每次新建窗口也会黑，34 帧）。
   框选窗口只有一个（`ensureOverlay`），截图快捷键开着时一直留着：Esc、完成后先变透明再藏起来、重新加载页面，下次干净；
   截完闲 12 秒整个换成新的、再让 Chromium 清一次缓存（`renewOverlayLater`，只有 Windows）：那几张整屏的 canvas 会留在显卡进程里，
   重新加载页面也不还，连截 9 次多占约 300 MB。
   换了屏才挪过去重新加载。按着截图时再按 Alt+A 不理（和微信一样），刚关掉马上再按就等页面加载好。
   窗口比屏幕矮 1 像素（`overlayBounds`）：和屏幕一样大的不透明窗口 Windows 当成全屏程序（`SHQueryUserNotificationState` 实测变成 2，
   任务栏藏起来），显示、关掉时切换显示方式，有的屏幕会闪；大 1 像素、不抢焦点、toolbar 类型都还算全屏，只有矮 1 像素不算。
   页面照屏幕的高度画（`screenHeight`，`--screen-h`），图不压扁，最底下 1 像素看不见。
   显示时 99% 不透明：Chromium 只把 100% 不透明的窗口当成挡住自己（挡住了就停下不画，截图关掉要重画、闪一下）；本机没能测出这一条。
   框选窗口 `thickFrame: false`：不然 Windows 11 显示无边框窗口时会播打开的动画。
   `snip:init` 带着鼠标位置（`cursor`）：第一帧就亮出鼠标下的窗口、显示放大镜。不带的话页面要等鼠标动了才知道，
   录屏里是先整屏压暗、34 毫秒后那个窗口才亮，也像闪一下。语言不等聊天室网页回话（Chat 在托盘里时慢），先用上一次的。
   0.1.8 试过先显示一层透明压暗、画面到了再铺上（快一些），看起来像动画，用户不要；
   用 GDI（BitBlt）自己截屏更快，但「截屏幕再输出」的小程序一运行就被 Windows 的防护删掉了，不用。
2. 在那块屏上盖一个无边框、置顶到 `screen-saver` 级别的窗口（`assets/snip.html` / `snip.js`，预加载 `snip-preload.ts`），
   显示冻住的画面（外壳把 `toBitmap()` 的 BGRA 原始像素发过去，页面里换成 RGBA 画到 canvas，不用先编码成 PNG）。
3. 拖出一块，之后拖手柄调整、拖中间移动（拖的时候有放大镜）；工具条上直接标注（矩形、椭圆、表情、箭头、画笔、马赛克、文字、撤销），
   画了标注后选区就固定了（和微信一样）。画好的框、椭圆、箭头、画笔、文字按住能挪（`shapeAt`，马赛克不能，拿着画笔、马赛克时也不挪；马赛克的鼠标是和笔刷一样大的半透明灰圆 `#ring`，不进导出的图；三档大小 `BRUSH`、格子 `BLOCK` 是在微信 4.2.1 上量的），框、椭圆、箭头还有小方块能改大小（`handlesOf`，画在 `#shade` 上，不进导出的图），挪和改大小都能撤销。标注存成屏幕真实像素，画在和画面一样大的 `#ink` canvas 上，导出时把画面和标注裁同一块叠起来。
   文字（两种语言）写在 `snip.js` 里，外壳只传 `lang`：先问聊天室网页的 `<html lang>`（300 毫秒没回话就算了），拿不到看 Windows 的语言。
   箭头三档的尺寸（`ARROW`）和表情刚贴上去的大小都是在微信 4.2.1 上量的。表情图在 `assets/snip-emoji.js`（第一次点「表情」才读），
   由 `scripts/make-snip-emoji.cjs` 生成；写成 data: 地址是因为从文件读的图画到 canvas 上以后就不能导出了。最近用过的记在 localStorage 的 `snip:emoji`。
   还没框选时：鼠标下的窗口用 3 像素的边框加小方块标出来（`#box`，边框在选区外面），放大镜写坐标和色值；按 Ctrl+C 走 `snip:color` 复制色值、退出，
   外壳在屏幕中间弹 `assets/toast.html`（`showColorCopied`）。尺寸是在微信 4.2.1 上量的。
4. 结束：「完成」（回车、双击、Ctrl+C）放进剪贴板；「发到聊天」也放进剪贴板，再把 PNG 交给网页（`snip:shot`，带 `{ annotated: true }`），
   网页直接放进当前会话的附件（没开着会话先去 `/chat`）。从网页的剪刀开始的（`fromChat`），「完成」也交给网页。
   「保存」先关掉框选窗口，再弹保存对话框（默认「图片」文件夹）。取消：Esc、没选区时右键（有选区时右键是清掉重框）。
   0.1.4 的外壳不带 `annotated`，网页还是在截图编辑器里打开。

快捷键可选 Alt+A、Ctrl+Alt+A、Ctrl+Shift+A、Alt+Shift+A 或不用，在网页「个人资料 → 通知」的桌面版一块里改，
记在 `%APPDATA%\chat-desktop\snip-shortcut`。被别的程序占了（微信、QQ 的截图常用 Alt+A / Ctrl+Alt+A）启动时弹一次通知，设置里也显示。
现在一次只截鼠标所在的一块屏，不能跨屏框选。

窗口位置：Electron 拿不到别的窗口的位置，`native/windows.cs` 用 Windows 自带的 C# 编译器（`%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`，
.NET Framework 4 自带，只能写 C# 5）在 `npm run build` 时编成 `dist/windows.exe`（`scripts/build-windows.cjs`），打包时 `asarUnpack` 放到 asar 外面才能运行。
它只输出「句柄 左 上 右 下」（从最上面到最下面，跳过最小化、点不到的透明层、别的虚拟桌面上的），不读标题和内容。
`windows.exe parts` 还在每个窗口前面列出「占了窗口大部分的那一块」（宽至少 60%、高至少 50%）：浏览器地址栏下面的网页、
Electron 程序标题栏下面的内容，从子窗口和界面自动化（UI Automation）里找，只往大块里面看，约 0.2 秒，0.9 秒到点就输出。
按钮、侧边栏、地址栏这些小块不认（0.1.7 认过，用户觉得不如微信准）。
截图快捷键开着时 `windows.exe serve` 一直开着（`src/windowHelper.ts`），一行一个请求，回答最后一行是「.」：
每次现启动要 0.1 秒多，问大块又要 0.3 秒左右（界面自动化每次重新加载），开着时 `under x y`（只问鼠标下最上面那个窗口的大块）约 20 毫秒，
`parts`（全部）约 0.1 秒。框选窗口只等 `under` 的，显示以后 `parts` 到了用 `snip:windows` 换上：鼠标下亮着的框不变，鼠标一动按新的算。
它没开着、不回话时还是每次现启动（等带大块的那份）。框选窗口截图快捷键一开就建好（`prepareOverlay`）。
`CHAT_DESKTOP_DEBUG=1` 时打印按快捷键后每一步的毫秒数（`snip time`），实测从按键到看得见约 0.22 秒（为了不闪多等 60 毫秒；以前 0.5 秒）。
刚关掉截图窗口马上再按：最新一帧里可能还有它（已经压暗的那张，定格出来像闪一下，自测 5 次里 2 次），
所以要 `snipClosedAt` 之后 20 毫秒以后截的一帧（`grab(display, after)`，按帧的截屏时间算；屏幕不动时不出新帧，最多等 0.15 秒就用最新的）。
第一次运行时杀毒软件可能先扫一下这个新程序，那一次会慢（最多等 1.5 秒，超时就没有自动框窗口）。

钉在桌面：选区连同标注变成一个置顶、不在任务栏的小窗口（`assets/pin.html` / `pin.js`，预加载 `pin-preload.ts`），摆在原处、原大小。
拖动、滚轮缩放（原大小的 20%–400%）、双击或 Esc 关掉；右键菜单（复制、保存、关闭）由外壳弹。`thickFrame: false`：不然无边框窗口带着看不见的缩放边，位置偏 7 像素。
旧外壳没有 `startSnip`，网页的剪刀走浏览器的共享屏幕（会弹「选择要共享的内容」）。

提取文字：`native/ocr.cs` 同样在 build 时编成 `dist/ocr.exe`，用 Windows 自带的 `Windows.Media.Ocr`（引用 `System32\WinMetadata` 里的 winmd，
不需要装 SDK），优先中文（zh-Hans）。外壳把选区存成临时 PNG，跑它（20 秒超时），结果显示在 `assets/ocr.html` 的窗口里（预加载 `ocr-preload.ts`），
图在左、可改的文字在右。电脑没装任何识别语言时提示去「设置 → 时间和语言 → 语言和区域」给中文装「光学字符识别」。编不出 `ocr.exe` 时工具条上不显示这个按钮。

长截图：选好区域点「长截图」，外壳在原处放一个透明、点得穿的框（`assets/scroll.html`，预加载 `scroll-preload.ts`，`setContentProtection` 自己不进截图），
每 160 毫秒左右截一次这块，交给 `src/stitch.ts` 拼：每行算 32 段平均亮度当特征，顶上、底下不动的行（固定标题栏、输入框）不参与比较，
找出内容往上移了多少行再接上新露出来的行。比特征不比像素：缩放 125%、150% 时滚到半个像素，文字边缘每次都不一样。
只认往下滚；滚太快对不上时提示往回滚一点。最高 30000 像素，10 分钟自动结束。鼠标移到旁边的面板上时框才接收点击。

自动滚：长截图开始时外壳开一个 `windows.exe wheel`，每拼好一张按 `src/autoscroll.ts` 算下一下滚多少，
把「x y 滚多少 跳过的句柄」写给它，它给选区中间下面最深的那个窗口 `PostMessage(WM_MOUSEWHEEL)`，不动真的鼠标。
一次滚选区高度的 35% 左右（浏览器里一格 120 = 100 CSS 像素）；对不上就往回滚一半、以后滚小一点；连着 4 次不动就停：
动过的算到底了，一次没动过的提示「这个窗口不能自动滚」（有的程序不认发过来的滚轮），用户照样能自己滚。面板上有暂停 / 继续。

## 调试

- `CHAT_DESKTOP_DEBUG=1 npm run dev`：终端里打印外壳收到的未读数、通知和自动更新的状态（只有类型和数字，不打印消息内容）。
- 加 `--remote-debugging-port=9223` 启动后可以用 Chrome DevTools 协议连进页面（`http://127.0.0.1:9223/json`）。
- 装好的 Chat.exe 也能加 `--inspect=9229` 连主进程（`--hidden` 是「开机时在后台运行」的启动方式，只在托盘）。
- 开发版的 Cookie 和浏览器分开，第一次要在窗口里登录；开发版不写开机启动项，也不注册 `chatapp://`。
- 开发版的数据在 `%APPDATA%\chat-desktop-dev`，和安装版分开，所以装好的 Chat 开着时也能 `npm run dev`
  （共用一个文件夹时开发版拿不到「只开一个」的锁，一启动就退出）。
- 标题栏：窗口用 `titleBarStyle: 'hidden'` + `titleBarOverlay`，右上角三个按钮由 Windows 画，网页画剩下的部分
  （`frontend/src/desktop/DesktopTitleBar.tsx`）。网页通过 `setTitleBarTheme('dark' | 'light')` 告诉外壳深浅色，
  按钮颜色在 `links.ts` 的 `titleBarColors`，要和 `tokens.css` 的 `--night`、`--mist` 一样。
  旧外壳没有 `setTitleBarTheme`，网页就不画标题栏。
- 隐藏在托盘时窗口不绘制，截不了图；`document.hasFocus()` 为 false，所以会弹通知。
