# Mac 上的截图：调研（2026-12-10）

只是调研，没有改代码。开发机是 Windows，下面标了「要 Mac 验证」的地方都还没在真机上试过。

## 一、macOS 自带的截图怎么用

| 按键 | 做什么 |
| --- | --- |
| ⌘ Cmd + ⇧ Shift + 3 | 截整个屏幕（多块屏各存一张） |
| ⌘ + ⇧ + 4 | 鼠标变十字，拖一个框截这一块。拖的时候按住空格能整体挪框，按住 Shift 只改一边，按住 Option 从中心往外拉；Esc 取消 |
| ⌘ + ⇧ + 4，再按空格 | 鼠标变相机，点哪个窗口截哪个窗口（带阴影；点的时候按住 Option 不要阴影）。也能点菜单栏、程序坞 |
| ⌘ + ⇧ + 5 | 截图工具栏：截全屏 / 截窗口 / 截选区、录全屏 / 录选区，右边「选项」 |
| ⌘ + ⇧ + 6 | 截 Touch Bar（有 Touch Bar 的老 MacBook Pro） |
| 上面任何一个再加 ⌃ Control | 不存文件，放进剪贴板，到聊天框里 ⌘ V 粘贴。最常用的是 **⌃ + ⌘ + ⇧ + 4** |

⌘ + ⇧ + 5 的「选项」里能设：

- 存到哪里：桌面（默认）、文稿、剪贴板、邮件、信息、预览，或者「其他位置…」。选了「剪贴板」以后，⌘ + ⇧ + 4 也直接进剪贴板，不用再多按 Control。
- 计时器：无 / 5 秒 / 10 秒。
- 显示浮动缩略图、记住上次的选区、截图里显示鼠标指针；录屏时选麦克风、显示点按。

**浮动缩略图**：截完右下角出现一张小图，停留约 5 秒。

- 不管它，到时间自动存成文件（文件名「截屏 2026-12-10 下午3.12.08.png」）。
- 点它，打开标注窗口：画笔、形状、文字、签名、放大镜、裁剪、旋转，做完点「完成」存，或者直接从分享按钮发出去。
- 把它直接**拖**进别的程序（比如聊天框）就是把这个文件拖过去；往右划掉就是马上存。
- 缺点：缩略图还在的那几秒，文件还没写到桌面。不想等可以在选项里关掉缩略图。

**预览（Preview）里标注**：双击截图在「预览」里打开，点工具栏的笔尖图标（标记工具栏），和缩略图里的工具一样，另外还能调整大小、导出成 JPEG / HEIC 等。

还有个命令行工具 `screencapture`（系统自带），后面方案 B 会用到：

```text
screencapture -i -c        交互截图（和 ⌘⇧4 一样，按空格换成点窗口），放进剪贴板
screencapture -i -c -U     显示 ⌘⇧5 那个工具栏
screencapture -iW -c       直接进入点窗口模式
```

## 二、网页版在 Mac 浏览器里：截完 ⌘ V 能不能直接发？

**能。** 看了代码：

- 输入框粘贴在 `frontend/src/chat/Composer.tsx` 的 `onPaste`：剪贴板里有文件、而且没有文字时，当附件加进来，图片插在光标处（和 Windows 上粘贴微信截图一样）。
  macOS 截到剪贴板的是 PNG 图片、没有文字，Chrome、Edge、Safari、Firefox 都会把它变成一个 `image.png` 文件交给网页，所以 **⌃⌘⇧4 截 → 在聊天框里 ⌘V → 发送** 走得通。
  「没有文字才当附件」这条刚好也挡掉了一种 Mac 上的怪情况：在 Finder 里 ⌘C 复制一个文件再粘贴，Chrome 给网页的是「文件名文字 + 文件图标的图片」，不挡的话会把图标当截图贴进来。
- 拖进来也行：`ConversationPage.tsx` 整个会话区接受拖文件，所以**把右下角的浮动缩略图直接拖进聊天窗口**就加成附件了，不用等它存到桌面。
- 网页里自己的剪刀按钮（借浏览器「共享屏幕」抓一帧，`snip/captureWeb.ts`）Mac 上也能用，但：
  - 第一次要在「系统设置 → 隐私与安全性 → 屏幕录制」里给浏览器打勾，然后**重启浏览器**；
  - 每次都要先在浏览器的选择框里点一下屏幕或窗口，比系统截图麻烦，Mac 用户多半直接用 ⌃⌘⇧4。
- **一个小问题（要 Mac 验证）**：网页里的快捷键 Ctrl+Alt+A 是按 `e.key === 'a'` 判断的。Mac 上按住 Option 再按 A，浏览器给的 `e.key` 是「å」，多半认不出来，Ctrl+Option+A 在 Mac 上可能没反应；
  按钮提示也写的是「Ctrl+Alt+A」，Mac 用户会找 ⌃⌥A。改成按 `e.code === 'KeyA'` 判断、Mac 上提示显示成 ⌃⌥A 就好，十几行的事。

结论：**网页版在 Mac 上不用专门做截图**，用系统截图 + ⌘V（或拖缩略图）已经顺手；可以在帮助里写一句「Mac 上按 ⌃⌘⇧4 截图后在聊天框 ⌘V」。

## 三、桌面版（Electron）在 Mac 上

### 现在的情况

桌面版**现在只出 Windows 版**（`desktop/package.json` 的 `dist` 是 `electron-builder --win`），还没有 Mac 安装包。截图这一整套是照着 Windows 写的：

| 部件 | 文件 | Mac 上 |
| --- | --- | --- |
| 全局快捷键 Alt+A | `main.ts` `applySnipShortcut`，选项在 `snip.ts` | `globalShortcut` Mac 也有，但 Option+A 是打「å」的键，要换成 ⌃⌘A（微信 Mac 版默认就是 Control + Command + A） |
| 取屏窗口（按键时现开画面，约 0.12 秒；2026-12-28 以前是一直开着） | `screenFeed.ts` | 开头写死了只在 `win32` 开；Mac 上会退回 `desktopCapturer` 现截（慢，0.5–1 秒以上） |
| 窗口位置（鼠标停在窗口上框整个窗口、浏览器只框网页） | `windows.exe`（`native/windows.cs`） | 没有，Mac 上只能手动框 |
| 提取文字 | `ocr.exe`（Windows 自带识别） | 没有；Mac 可以用系统的 Vision 框架另写 |
| 长截图自动滚 | `windows.exe wheel` | 没有；Mac 要用 CGEvent 发滚轮，还要「辅助功能」权限 |
| 框选窗口 | `main.ts` `createOverlayWindow` | 有很多 Windows 专门的处理（窗口矮 1 像素、99% 不透明、`thickFrame`），Mac 要另调 |

### Mac 上要过的几道坎

1. **「屏幕录制」权限**（最大的一道）
   - 没给权限时截出来只有桌面壁纸和自己的窗口，别的程序都是空的。
   - 第一次调用 `desktopCapturer.getSources` 时系统会弹框，并把 Chat 加进「系统设置 → 隐私与安全性 → 屏幕录制」的列表；用户打勾后**必须退出重开 Chat** 才生效。
   - 用 `systemPreferences.getMediaAccessStatus('screen')` 先看状态（`granted` / `denied` / `not-determined`），没给就弹我们自己的说明，带一个按钮打开设置页（`x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture`），给完提示重开。
   - macOS 15 Sequoia 起，系统会**定期（约每月一次）再问一次**「是否继续允许 Chat 录屏」，对所有截图、录屏、会议软件都一样，开发者绕不过去。
   - Electron 的已知问题：没权限时 `getSources` 有的版本会一直不返回，要加超时。
   - 权限是记在**代码签名**上的：没签名的开发版每次重新打包都算新程序，要重新授权，开发调试会很烦。
2. **签名和公证**：Mac 版要发给别人用，得有 Apple 开发者账号（每年 99 美元）签名并公证，不然打开时被 Gatekeeper 拦（「无法验证开发者」），自动更新（electron-updater）在 Mac 上也要求签名过的程序。这是做 Mac 桌面版本身的前提，不只是截图。
3. **Retina**：Mac 屏幕缩放比一般是 2（`display.scaleFactor`）。现在的 `capturePixels` 已经按缩放比算真实像素，这部分基本能用，但框选窗口里的坐标换算要在真机上核对。
4. **多显示器**：每块屏缩放比可能不同（外接屏常是 1，笔记本屏是 2）。现在是「截鼠标所在那块屏」，思路可用。
5. **全屏 App 和多桌面（Spaces）**：Mac 上全屏的程序在单独的桌面里，普通置顶窗口盖不上去。框选窗口要 `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })` 加 `setAlwaysOnTop(true, 'screen-saver')`，
   Electron 为此会临时改程序类型，可能让程序坞图标闪一下；有人反映有的系统版本上还是盖不住。**要 Mac 验证**。
6. **菜单栏和刘海**：带刘海的 MacBook，屏幕顶部那一条是菜单栏、刘海区域。框选窗口要用 `display.bounds`（整块屏）而不是 `workArea`，并且盖过菜单栏（`screen-saver` 层级可以），刘海那块截出来是黑的或菜单栏，正常。
7. **快捷键冲突**：⌃⌘A 被微信占了时 `globalShortcut.register` 返回 false，现在的「快捷键被占用」提示可以照用；选项列表要给 Mac 一套（⌃⌘A、⌥⌘A、⌃⇧A 之类）。

### 取巧做法：直接调用系统的 `screencapture -i -c`

按 ⌃⌘A 时，外壳运行 `screencapture -i -c`（或 `-iU` 出工具栏），用户用系统自己的十字框选（空格可以切到点窗口），截完进剪贴板；
程序结束后外壳读剪贴板的图（`clipboard.readImage()`），像现在一样经 `snip:shot` 交给网页，网页打开现成的图片编辑器（`ImageEditor`：裁剪、标注）再放进输入框。

| | 系统 `screencapture` | 自己做框选（照搬 Windows 版） |
| --- | --- | --- |
| 手感 | 和 Mac 原生一模一样，Mac 用户最熟 | 可以做成和 Windows 版、微信一样 |
| 窗口吸附、Retina、多屏、全屏 App、Spaces、菜单栏 | 系统都处理好了 | 每一样都要自己做、在真机上调 |
| 速度 | 按下就出十字，没有等待 | 没有 screenFeed 时要等 `desktopCapturer` 0.5 秒以上 |
| 标注 | 框选时没有工具栏，截完在我们的编辑器里标注（多一步） | 框选时就有工具栏（钉图、提取文字、长截图…） |
| 权限 | 也是我们的程序启动的，多半同样要「屏幕录制」权限（**要 Mac 验证**） | 要「屏幕录制」权限 |
| 用户取消 | 按 Esc 退出、剪贴板没变，要分得清（比较剪贴板前后） | 自己控制 |
| 工作量 | 约 1–2 天 | 约 1–2 周以上 |

另外注意：读剪贴板会把用户剪贴板里原来的东西换掉（截图本来就进剪贴板，和 Windows 版「完成」也放剪贴板一样，可以接受）。
也可以不用剪贴板，用 `screencapture -i 临时文件.png`，读完删掉，这样用户剪贴板不动。

## 四、建议

1. **网页版**：不用新做截图。修一下 Mac 上 Ctrl+Option+A 认不出来、提示写成 ⌃⌥A 的小问题（半天以内，要 Mac 验证），帮助里写一句「⌃⌘⇧4 截图后 ⌘V」。
2. **要不要出 Mac 桌面版**先定下来：前提是 Apple 开发者账号、签名公证、一台 Mac（或 GitHub Actions 的 macOS 机器）来打包和测试。没有这些，截图无从谈起。
3. **如果出 Mac 桌面版**，截图分两步：
   - 第一步用 `screencapture -i` 的取巧做法：快捷键 ⌃⌘A（和微信 Mac 版一样）、权限检查和引导、截完进我们的编辑器再放进输入框。约 1–2 天，加上 Mac 上测。
   - 用户觉得不够像微信再做第二步：把框选窗口搬到 Mac（全屏 / Spaces、Retina、多屏、用 Swift 小程序读窗口位置做吸附、Vision 做提取文字），约 1–2 周，大部分时间在真机上调。

## 五、必须在 Mac 上验证的

- 网页里 Ctrl+Option+A 的 `e.key` 到底是什么（Chrome、Safari 各试一次）。
- Safari 粘贴 ⌃⌘⇧4 的截图、拖浮动缩略图进聊天窗口是否都成附件（Chrome 应该没问题）。
- 从 Electron 里启动的 `screencapture -i` 是否需要 Chat 自己有「屏幕录制」权限；没权限时截出来是什么。
- 用户按 Esc 取消时 `screencapture` 的退出码、剪贴板是否没动。
- 框选窗口能不能盖在全屏程序上、切桌面时的表现、刘海机型菜单栏那一条。
- 每月一次的重新授权弹框出来时，截图快捷键的表现。

## 参考

- macOS Sequoia 录屏权限每月再问一次：[9to5Mac](https://9to5mac.com/2024/08/14/macos-sequoia-screen-recording-prompt-monthly/)、[TidBITS](https://tidbits.com/2024/08/19/apple-reduces-excessive-sequoia-permission-requests-shifts-to-monthly)
- Electron 没权限时 `getSources` 不返回：[electron#42143](https://www.github.com/electron/electron/issues/42143)
- 窗口盖在全屏程序上（`visibleOnFullScreen`）：[Electron 提交 #24956](https://ayakael.net/mirrors/electron/commit/53668445bac8a9cd602300fe13f57bd2c01e8035)、[Apple 开发者论坛](https://developer.apple.com/forums/thread/26677)
