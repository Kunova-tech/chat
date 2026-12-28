# ADR-0034：Mac 版的截图：同一套框选页面，截屏、找窗口、提取文字换成一个 Swift 小程序

- 状态：已采纳（用户 2026-12-15 同意设计，「开始做」）
- 日期：2026-12-15
- 补充 [ADR-0033](0033-mac-desktop-without-apple-account.md)（Mac 版第一版没有截图）

## 决定

- **体验和 Windows 版一样**（用户的规矩：和微信并排比）：按快捷键马上出定格的整屏画面，没有过渡；鼠标停在窗口上框住整个窗口，
  停在浏览器上能只框网页那一块；框选、标注、发到聊天、复制、保存、钉在桌面、提取文字、长截图都用现在的页面（`assets/snip.*` 等），两边一样。
- **快捷键默认 ⌥A**（Option+A，就是 Windows 的 Alt+A，用户定的）。⌥A 平时打出字母「å」，注册成全局快捷键后在所有程序里都变成截图，
  要打「å」的人在设置里换：⌃⌘A（Mac 版微信用的）、⌃⌥A、⇧⌘A 或不用（`MAC_SNIP_SHORTCUTS`）。界面上写成 Mac 的符号。
- **Windows 小程序做的事，Mac 上由一个 Swift 小程序 `chat-snap` 做**（`desktop/native/mac/snap.swift`）：
  - 截屏：苹果的 ScreenCaptureKit（`SCScreenshotManager`，macOS 14 起），按键时现截一张，预计 0.05–0.1 秒，按真实像素写成 BGRA 临时文件，外壳读完就删。
    不照搬 Windows 当时那种一直开着的屏幕画面（`screenFeed.ts`，2026-12-28 起 Windows 也改成按键时才开）：Mac 上一直开着，菜单栏会一直亮着「正在录屏」。
    不用 `screencapture` 命令（0.2–0.4 秒、要写 PNG）和 desktopCapturer（0.5–1 秒），太慢；它们只在小程序不在、macOS 14 以前时兜底。
  - 找窗口：`CGWindowListCopyWindowInfo`（第 0 层的普通窗口，从上到下），坐标和 Electron 一样用点，不用换算。
  - 浏览器网页那一块：辅助功能接口找窗口里宽 ≥ 60%、高 ≥ 50% 的网页区域（`AXWebArea`），和 Windows 的界面自动化一样只往大块里找。
    Chrome、Edge 这类浏览器要先设 `AXEnhancedUserInterface` 才交出网页结构（读屏软件也这样做），Electron 程序设 `AXManualAccessibility`。
    要用户另开「辅助功能」权限；不开时只能框整个窗口。
  - 提取文字：苹果自带的 Vision（中文优先，不联网）。
  - 和 `windows.exe serve` 同一种一问一答（`src/windowHelper.ts` 两边共用），截图快捷键开着时一直开着；多了 `shot`（截屏）和 `request`（请系统把 Chat 放进屏幕录制列表）。
  - 在 GitHub 的 Mac 机器上编（`scripts/build-mac.cjs`，两种芯片各编一份再 `lipo` 合成），放在 `app.asar.unpacked`，和 App 一起 ad-hoc 签名。
    工作流里跑它的自检（把一行字画成图再认出来），这一步不用任何权限。
- **框选窗口在 Mac 上是不抢焦点的浮动面板**（`type: 'panel'`）：显示时不把 Chat 叫到前台，关掉后键盘回到原来的程序；
  盖住菜单栏和程序坞，每个桌面、全屏的程序上也能盖（`setVisibleOnAllWorkspaces`）。窗口和屏幕一样大（Windows 要矮 1 像素躲全屏判断，Mac 不用）。
  从网页的剪刀开始时，Windows 让 Chat 窗口变透明再截；Mac 直接让 ScreenCaptureKit 不截 Chat 的窗口。
- **「屏幕录制」权限**：没有时按快捷键，第一次请系统把 Chat 放进列表（系统弹自己的提示）；之后每次弹我们的说明（去「系统设置 → 隐私与安全性 → 屏幕录制」打开，
  系统会让 Chat 重新打开）。网页的「设置 → 通知」桌面版一块里显示两个权限开了没有，没开有「打开」按钮。
- **自动滚的长截图第一版不做**：往别的程序发滚轮也要辅助功能权限，先只能自己滚（面板上照旧显示「这个窗口不能自动滚」那一类提示）。

## 原因

- Swift 小程序能直接用苹果的接口，又快又不用多装东西；我们没有 Mac，只能在 GitHub 的 Mac 机器上编，Swift 是那里现成的。
- ScreenCaptureKit 是 macOS 15 起唯一不被系统反复提醒的截屏办法（旧的 `CGDisplayCreateImage` 在 macOS 15 的 SDK 里已经不能用了）。

## 后果

- **没签名的 App 每个版本系统都当成新的**：装了新版本以后「屏幕录制」（和「辅助功能」）多半要重新给——在列表里删掉旧的 Chat，再加一次。
  写在更新通知、设置里的说明和 runbook 里。macOS 15 起系统还可能隔一段时间问一次「还要允许 Chat 录屏吗」，我们改不了。
- 没有 Mac，自动的检查只到「编得过、两种芯片都在、签名有效、认得出字」；截屏、找窗口、框网页要权限，只能在真 Mac 上手动试（清单在 runbook「发布 Mac 版」）。
  特别是「一按就出来、不闪」，要和微信并排比一次。
- 给 Chrome 设 `AXEnhancedUserInterface` 后，有人说它的窗口动画会变慢；用户不开辅助功能权限时不会设。
