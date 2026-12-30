# ADR-0013：桌面版用 Electron 外壳加载线上网页版

- 状态：已接受
- 日期：2026-12-03

## 决定

desktop/ 是一个 Electron 外壳，加载线上网页版。外壳负责托盘常驻、开机自启（登录 Windows 后启动并最小化到托盘）、原生通知、任务栏未读数、单实例、chatapp:// 邀请链接、自动更新。安全设置：contextIsolation 开、nodeIntegration 关、sandbox 开、只允许加载自己的域名；preload 只暴露几个窄接口（未读数、通知、点通知后跳转、开机自启、版本号、标题栏深浅色、剪贴板里刚截的图、文件能不能开成自己的窗口，见 desktop/src/preload.ts），主进程只接受来自自己网页的调用。

补充（冲刺 5）：Electron 不支持浏览器推送，桌面版的通知来自 WebSocket 上的 `notification` 事件，由服务器按和浏览器推送同一套规则算好（ADR-0016），窗口不在前台时由外壳弹 Windows 通知。

补充（2026-12-25）：「刚截的图，要发吗？」要用剪贴板里的图。网页在外壳里仍然没有读剪贴板的权限（`links.ts`），改由 `readClipboardImage`（`clipboard:image`）给：
聊天窗口在前台、剪贴板里只有图片（没有文字和网页格式）、不太大才给 PNG，别的一律给空，剪贴板里的字网页永远拿不到。外壳不监听剪贴板，
网页收到自己的「剪贴板变了」通知时才来问一次（Electron 要等外壳碰过一次剪贴板才发这个通知，所以启动时先问一句有没有图，不读内容，`wakeClipboardNotices`）；Mac 会在程序自己读剪贴板时弹窗问，所以 Mac 上等人点了才读。

## 原因

一套 React 代码三端通用，网页一更新桌面版就是新的；全是 TypeScript，前端同事能接手。Electron 最成熟（Slack、Discord、VS Code 都在用）。

## 代价和放弃的方案

安装包约 100 MB，内存占用比原生应用高。安装包必须做代码签名，否则 Windows SmartScreen 会拦截。放弃：Tauri（更轻，但原生部分要写 Rust，接手门槛高）。
