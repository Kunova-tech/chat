# ADR-0020：安卓 App 用 Capacitor 外壳加载线上网页版，内部分发、自己更新

- 状态：已接受
- 日期：2026-12-06

## 决定

mobile/ 是一个 Capacitor 外壳（先做安卓，iPhone 以后加），像桌面版（ADR-0013）一样打开线上网页版（`server.url`），不把网页打进安装包。
网页一上线 App 里就是新的；只有外壳本身改了才要发新安装包（约 2 MB）。

- **一个插件、窄接口**：外壳只注册自己的 `ChatShell` 插件（`ChatShellPlugin.java`，网页那边 `frontend/src/native/bridge.ts`，两边一起改），
  照 `desktop/src/preload.ts` 的做法只暴露几件事：版本信息、深浅色、推送 token、清通知、打开时验证身份的设置、取分享进来的东西、来电事件。
  网页在浏览器和桌面版里拿到的 `native` 是 undefined，调用前先判断；旧外壳没有的方法都标成可选。
- **原生画面只有几个**：打开时的锁屏、连不上服务器、必须更新、来电。其他界面都是网页，外壳不另起一套 UI。
  （2026-12-11 起相册面板和通话画面也是原生画的，见 [ADR-0030](0030-android-native-gallery-and-call.md)。）
- **两个版本**：正式版 `app.chat.mobile`（只开 https 的正式网站），开发版 `app.chat.mobile.dev`（能开局域网的 http Vite，两个能同时装）。
- **只在自己的网站里跳**：`allowNavigation` 只有自己的域名，别的链接交给系统浏览器；聊天室的链接用 App Links（`/.well-known/assetlinks.json`）
  直接进 App，只认 `https://` 的自己域名，换成站内路径交给网页跳。
- **内部分发、自己更新**：不上应用商店。安装包和 `latest.json` 放在服务器的 `/android/`（`mobile/scripts/release.mjs` 打包并写清单）。
  App 打开时、在后台超过 4 小时回来时读清单：有新版问一下，低于 `minVersionCode` 挡住整个 App 只能更新；安装包下载到 App 的缓存目录，
  sha256 对上才交给系统安装。网页版在安卓手机的浏览器里显示「下载安卓 App」（也读这个清单）。
- **签名密钥**在仓库外面，路径和密码只在打包时的环境变量里（`docs/runbook.md`「安卓签名密钥」）。

## 原因

和桌面版一样，一套 React 代码三端通用，前端同事能接手；Capacitor 的插件机制让网页做不到的事（推送、指纹、分享进来、来电）可以写少量原生代码补上，
iPhone 以后也用同一个外壳。公司内部不到 100 台手机，自己发安装包、自己更新，比上架两个商店省事，也不用等审核。

验证过的风险：Capacitor 9 在页面加载前注入桥接脚本，网站现在的 CSP（`default-src 'self'`）不用放宽；
正式版开 R8 压缩后插件方法照样能调（Capacitor 自带的保留规则），华为推送 SDK 要加它文档里的保留规则（`proguard-rules.pro`）。

## 代价和放弃的方案

- 没网时 App 只有「连不上服务器」页（打开过一次后网站自己的 service worker 能显示离线页）。
- 自己发的安装包第一次装、第一次自己更新时，手机都要用户允许「安装未知应用」；谷歌的 Play 保护机制还会建议扫描。步骤写在 runbook 和下载入口的小字里。
- 签名密钥丢了，所有人都得卸载重装，所以要和数据库备份一样备份。
- 放弃：Expo / React Native（要重写一套界面）；Kotlin + Swift 两份原生（同样的外壳写两遍）；把网页打进安装包（网页每次更新都要出包，违背初衷）。
