# ADR-0033：Mac 桌面版不用苹果开发者账号：ad-hoc 签名、在 GitHub 的 Mac 机器上打包、只提示更新

- 状态：已采纳
- 日期：2026-12-15
- 补充 [ADR-0013](0013-electron-desktop.md)（桌面版外壳，原来只有 Windows）

## 决定

- **同一个 Electron 外壳**（`desktop/`）加 Mac 的打包配置（`package.json` 的 `build.mac`），打一个 **universal 的 dmg**
  （Apple 芯片和 Intel 都能用，约是单一芯片的两倍大）。不分两个 dmg：浏览器分不出 Mac 是哪种芯片（Apple 芯片的 Safari 也自称 Intel），
  网页上只能给一个下载按钮。
- **不申请苹果开发者账号（每年 99 美元），不公证**。App 只做 **ad-hoc 签名**（`identity: "-"`，`hardenedRuntime: false`）。
  不能完全不签：Apple 芯片的 Mac 不运行没签名的程序，下载来的会被说成「已损坏，应移到废纸篓」，连「仍要打开」都没有。
  ad-hoc 签名的 App 第一次打开会被拦一下，用户右键「打开」，或者到「系统设置 → 隐私与安全性」点「仍要打开」，之后就正常了。
  这两句写在网页的「下载 Mac 版」下面。`hardenedRuntime` 要关：开着时系统只让 App 加载同一个开发者团队签的库，
  ad-hoc 签名没有团队，Electron 自己的框架加载不了。
- **在 GitHub Actions 的 `macos-15` 机器上打包**（`.github/workflows/desktop-mac.yml`，只手动运行）：用户只有 Windows 电脑，
  Mac 的 dmg 只能在 Mac 上打。仓库是公开的，Actions 的 Mac 机器不收钱。打好的 dmg 和清单作为 artifact 下载，再拷到服务器。
- **不自动更新，只提示**：electron-updater 在 Mac 上靠 Squirrel.Mac，它要求新旧两版都有正式的开发者签名，ad-hoc 的装不上。
  所以 Mac 版每 4 小时读一次 `/desktop/mac/latest-mac.json`（打包时 `scripts/mac-manifest.cjs` 写：版本、dmg 文件名、大小、sha512），
  有更新的版本弹一次通知、菜单栏菜单里多一项「下载新版本」，点了在浏览器里下载 dmg，用户自己拖进「应用程序」替换。
  dmg 只从同一个网站的 `/desktop/mac/` 拿，清单里只认普通的文件名（`src/macUpdate.ts`）。
  Windows 版的自动更新不变。
- **放在服务器原来的 `/desktop/` 下的 `mac/` 子文件夹**（VPS 上 `/opt/chat/data/desktop/mac/`）：Caddy 和 compose 已经在提供
  `/desktop/`，不用加新的卷和路由，只让 `.json` 也不缓存、`.dmg` 带上 Mac 认的类型。
- **Mac 上和 Windows 不一样的地方**（`main.ts` 按 `process.platform` 分）：
  - 托盘换成菜单栏图标（黑白的模板图 `assets/trayTemplate.png`，系统按深浅色配色）；未读数用 Dock 图标的数字角标（`app.dock.setBadge`）。
  - 有系统的应用菜单（编辑、显示、窗口）：Mac 上复制、粘贴、全选、退出的快捷键挂在菜单上，没有菜单就不灵。
  - 关掉窗口留在 Dock 里，点 Dock 图标再打开（`activate`）；⌘Q 才退出。不弹 Windows 的「还在后台运行」气泡。
  - 用系统的标题栏，网页不画自己的标题栏（左上角红黄绿按钮会盖住网页标题栏左边的按钮）。
  - 没有 AppUserModelID、`power.exe`（Windows 的效率模式），也没有「开机时在后台运行」（Mac 的登录项带不了参数）。
  - `chatapp://` 链接走 `open-url` 事件；从 dmg 里直接打开时问一次要不要移到「应用程序」，不在「应用程序」里时不写登录项。
  - 通话要的麦克风、摄像头写了用途说明（`NSMicrophoneUsageDescription`、`NSCameraUsageDescription`），第一次用时系统问一次。
    网页要用时外壳先问系统（`askForMediaAccess`），系统不给就让网页也收到拒绝，这样会提示去哪里打开（2026-12-25 补，没在真的 Mac 上试过）。
- **截图（Alt+A）第一版 Mac 上不做**（后来由 [ADR-0034](0034-mac-screenshot.md) 补上，快捷键 ⌥A）：框选窗口、认出屏幕上的窗口、提取文字、长截图的自动滚都靠 `native/` 里 Windows 的小程序，
  Mac 上还要先拿「屏幕录制」权限。preload 在 Mac 上不给网页 `startSnip`，网页的剪刀照旧外壳的样子走共享屏幕（Mac 用系统自带的选择器）。
  Mac 用户可以先用系统的截图（⇧⌘4，或 ⇧⌘5），截好粘贴进输入框。

## 原因

- 公司里只有少数人用 Mac，为这个一年 99 美元、还要人管证书，不划算；内部用，第一次多点一下可以接受。
- 将来买了账号，只要改 `build.mac`（去掉 `identity: "-"`、打开 `hardenedRuntime`、加公证），在 Actions 里放证书和 App 专用密码，
  再把 Mac 也换回 electron-updater 的自动更新（要多打一个 zip），网页和服务器这边不用动。

## 后果

- 每次更新 Mac 用户都要自己下载、拖进去替换，而且新的 dmg 第一次打开又会被拦一下（签名每次都不同）。
- 没公证的 App，macOS 以后的版本可能拦得更严（macOS 15 起右键「打开」已经不够，要去「隐私与安全性」点「仍要打开」）。
- 要 macOS 13 及以上：Electron 44 起不支持 macOS 12。
- 没在真的 Mac 上测过。上线前要在一台 Apple 芯片的 Mac 上照 `docs/runbook.md`「发布 Mac 版」最后一步过一遍。
- Mac 在窗口藏起来、睡眠时可能把 Chat 放慢（App Nap），通知晚到；重连后补弹（`frontend/src/desktop/missedNotices.ts`）还是有。
