# 安卓 App 外壳 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 做一个 Capacitor 安卓外壳（`mobile/`），打开线上网页版，带上推送（FCM + 华为）、通知随已读清掉、打开 App 时解锁、
分享进来、App Links、来电界面底子、状态栏 / 安全区和自更新；后端加原生推送通道。

**Architecture:** 外壳只有一个自己写的 Capacitor 原生插件 `ChatShell`（Java），网页经 `window.Capacitor.Plugins.ChatShell`
调它，前端包一层 `frontend/src/native/bridge.ts`（浏览器和桌面版里是 undefined）。锁屏、连不上服务器、必须更新、来电是原生画面，
其余全是网页。后端在 notification 模块里加「原生设备」表和按家分开的推送网关（FCM、HMS），规则沿用 `PushNotifier.wants`。

**Tech Stack:** Capacitor（当前稳定大版本，开工时 `npm view @capacitor/core version` 确认）、Android Gradle、Java 17+、
androidx.biometric、Firebase Messaging、Huawei Push Kit；Spring Boot（现有）；React（现有）。

**Spec:** `docs/superpowers/specs/2026-12-06-android-app-shell-design.md`

## Global Constraints

- 只在公司内部发，不上架；APK 放 VPS `/opt/chat/data/android/`，Caddy 在 `/android/*` 提供，`latest.json` 不缓存。
- 包名：正式版 `app.chat.mobile`，开发版 `app.chat.mobile.dev`，两个能同时装；只有开发版允许 http 明文。
- 正式版加载 `https://chat.kunzzgroup.com`（打包时可换）；开发版加载局域网 Vite 地址（构建参数传入）。
- 不把网页打包进 APK。CSP 不许整站加 `'unsafe-inline'`。
- 网页里所有调外壳的地方，在浏览器、桌面版、旧外壳里都要安全地什么也不做。
- 消息内容、推送 token、密钥不进日志（ADR-0011）；`google-services.json`、`agconnect-services.json`、keystore、服务端密钥不提交。
- 「打开 App 时验证身份」默认关，时间选项：立即 / 1 分钟 / 5 分钟 / 15 分钟，默认 1 分钟；按手机存。
- 自更新清单：`{ "version", "versionCode", "minVersionCode", "url", "sha256" }`；打开时、后台回来超过 4 小时时检查。
- 来电数据消息字段：`type: "call"`、`callId`、`conversationId`、`callerName`、`callerAvatarUrl`；后端第一版不发。
- 前端风格：不写分号、单引号、一行 120–130 字；不跑 prettier；文字进 `i18n/zh.ts` 和 `en.ts`。
- 数据库只加新脚本（下一个是 `V12__…`）。改接口 / 事件同一个提交改 openapi / events.md；用户看得到的改动记 CHANGELOG「未发布」。
- 账号由用户自己操作（Firebase 控制台、华为 AppGallery Connect）；下载 Android SDK 前先问用户。

## Review Focus

1. **退出登录后换人登录**：旧用户的原生 token 必须先从后端删掉，新用户登录后重新登记；同一个 token 登记到新用户时从旧用户名下移走。
2. **App 在前台时来了推送**：不弹系统通知（WebSocket 已经提醒），但已读同步消息照样清通知。
3. **没有谷歌服务也没有华为服务的手机**：推送状态是 `none`，网页设置显示原因，App 其余功能正常，不崩。
4. **外壳在网页加载前就被锁住**：冷启动、后台回来超时，聊天内容一帧都不露（最近任务里也看不到）；验证取消时 App 不进入网页。
5. **旧外壳 + 新网页 / 新外壳 + 网页还没发布**：网页调不存在的方法要有退路（`typeof fn === 'function'` 判断或 try/catch）。

---

### Task 1: 工具和验证（远程网址 + CSP）

**Files:**
- Create: `mobile/package.json`、`mobile/capacitor.config.ts`、`mobile/android/`（`npx cap add android` 生成）、`mobile/.gitignore`、`mobile/README.md`
- Modify: `.gitignore`（`mobile/release/`、`mobile/android/app/google-services.json`、`mobile/android/app/agconnect-services.json`、`*.keystore`）

**Interfaces:**
- Produces: 能跑的 Capacitor 安卓项目；ledger 里一条 `Ruling:` 写明 CSP 用了哪条退路（或不需要）。

- [ ] **Step 1:** 问用户后装 Android 命令行工具（SDK、platform-tools、一个 build-tools、一个 platform），设 `ANDROID_HOME`；
  装模拟器（emulator）和一个带 Google Play 的 x86_64 系统镜像，建一台虚拟手机（用户选了模拟器；华为推送最后用华为手机或华为云调试测）。
- [ ] **Step 2:** `mobile/` 里 `npm init`，装 `@capacitor/core @capacitor/cli @capacitor/android`，`npx cap init Chat app.chat.mobile`，
  `npx cap add android`。`capacitor.config.ts` 的 `server.url` 从环境变量 `CHAT_APP_URL` 读，默认 `https://chat.kunzzgroup.com`；
  `server.allowNavigation` 只有这个域名；`webDir` 指一个只放离线页的 `mobile/www/`。
- [ ] **Step 3:** 写一个最小的 `ChatShell` 插件，只有 `echo({ value }): Promise<{ value }>`，在 MainActivity 注册。
- [ ] **Step 4:** 装到真机，打开正式站，Chrome `chrome://inspect` 连上，在控制台跑 `await Capacitor.Plugins.ChatShell.echo({ value: 'ok' })`。
  Expected: 返回 `{ value: 'ok' }`，控制台没有 CSP 报错。看不到 `Capacitor` 时看报错是不是 CSP 挡住了注入脚本。
- [ ] **Step 5:** 不通时按设计文档的顺序试：① Caddyfile CSP 加注入脚本的 `'sha256-…'`；② 外壳在 User-Agent 后面加 `ChatApp/<版本>`，
  Caddy 对带这个标记的请求放宽 `script-src`；③ 不用 Capacitor 注入，外壳 `addJavascriptInterface` 自己暴露最小的桥。
  选中的一条写进 ledger 的 `Ruling:`，并让 `ChatShell.echo` 在真机上跑通。
- [ ] **Step 6:** 不管选哪条，外壳都在 User-Agent 后加 ` ChatApp/<versionName>`（后面任务和下载入口用它判断）。
- [ ] **Step 7:** Commit：`Mobile: Capacitor Android shell loads the live site`。

### Task 2: 外壳基础：导航规则、连不上服务器、状态栏和安全区、getInfo

**Files:**
- Create: `mobile/android/app/src/main/java/app/chat/mobile/ChatShellPlugin.java`、`UrlPolicy.java`、`ShellInfo.java`
- Create: `mobile/android/app/src/test/java/app/chat/mobile/UrlPolicyTest.java`
- Create: `mobile/www/index.html`（连不上服务器页：中英文、跟系统深浅色、「重试」重新加载 server.url）
- Modify: `mobile/android/app/build.gradle`（`productFlavors { prod; dev }`，dev 的 `applicationIdSuffix ".dev"`、
  `resValue` 应用名「Chat 开发版」、`usesCleartextTraffic` 只给 dev；`versionCode` / `versionName` 从 `mobile/package.json` 读）
- Create: `frontend/src/native/bridge.ts`、`frontend/src/native/bridge.test.ts`
- Modify: `frontend/src/lib/theme.ts`（render 时调 `native?.setTheme`）、`frontend/src/styles/mobile.css`（安全区用 `max(env(...), var(--native-inset-*, 0px))`）

**Interfaces:**
- Produces（Java）: `UrlPolicy.isOwn(String url, String appOrigin): boolean`、`UrlPolicy.shouldOpenExternally(String url, String appOrigin): boolean`
- Produces（TS，`frontend/src/native/bridge.ts`）:
  ```ts
  export type PushProvider = 'fcm' | 'hms' | 'none'
  export interface NativeInfo { version: string; versionCode: number; platform: 'android'; pushProvider: PushProvider; dev: boolean }
  export interface ChatNativeBridge {
    getInfo(): Promise<NativeInfo>
    setTheme(options: { theme: 'dark' | 'light' }): Promise<void>
    addListener(event: 'navigate', cb: (e: { url: string }) => void): Promise<{ remove(): void }>
    // 后面的任务往这里加方法，全部标成可选（旧外壳没有）
  }
  export const native: ChatNativeBridge | undefined
  export const isNativeApp: boolean
  ```
  `native` 取 `window.Capacitor?.isNativePlatform?.() ? window.Capacitor.Plugins?.ChatShell : undefined`，不引入 `@capacitor/core`。

- [ ] **Step 1: Write the failing tests**
  - `UrlPolicyTest`：`isOwn("https://chat.kunzzgroup.com/chat", origin)` 为 true；`https://chat.kunzzgroup.com.evil.com/`、
    `http://chat.kunzzgroup.com/`（正式版 origin 是 https）、`javascript:` 为 false；`https://example.com/a` 的 `shouldOpenExternally` 为 true；
    `blob:` / `data:` 都不外开也不算自己的导航。
  - `bridge.test.ts`：没有 `window.Capacitor` 时 `native` 是 undefined、`isNativeApp` 是 false；`isNativePlatform()` 返回 true 且有
    `Plugins.ChatShell` 时 `native` 是它；`isNativePlatform` 不存在时不抛错。
- [ ] **Step 2:** `cd mobile/android; ./gradlew testProdDebugUnitTest`、`cd frontend; npx vitest run src/native`。Expected: 两边都 FAIL（类和模块不存在）。
- [ ] **Step 3:** 实现 `UrlPolicy`；在 `MainActivity`（继承 `BridgeActivity`）里接上：自己域名内导航放行，外部链接 `Intent.ACTION_VIEW` 交给系统浏览器。
  主框架加载失败（`onReceivedError` 且是主框架）时换到 `mobile/www/index.html`。
- [ ] **Step 4:** 实现 `getInfo`（`pushProvider` 先固定 `none`，Task 5 填）、`setTheme`（状态栏、导航栏图标深浅色和背景色：深 `#0c1628`、浅 `#f4f5fa`，和 `lib/theme.ts` 一致）。
  铺满全屏（edge-to-edge），用 `ViewCompat.setOnApplyWindowInsetsListener` 把系统栏和键盘的 inset（dp 换算成 CSS px）写成
  `--native-inset-top/right/bottom/left`（`evaluateJavascript` 设到 `document.documentElement.style`），页面加载完和 inset 变化时都写。
- [ ] **Step 5:** 实现 `bridge.ts`；`theme.ts` 的 render 里 `native?.setTheme({ theme })`（catch 掉错误）；`mobile.css` 里现有的
  `env(safe-area-inset-*)` 改成 `max(env(safe-area-inset-*), var(--native-inset-*, 0px))`。
- [ ] **Step 6:** 相机、相册、文件、麦克风、定位：`AndroidManifest.xml` 加 `CAMERA`、`RECORD_AUDIO`、`ACCESS_FINE_LOCATION`、`ACCESS_COARSE_LOCATION`；
  确认 Capacitor 的 WebChromeClient 处理 `<input type="file">`（含拍照）、`getUserMedia` 和定位的权限请求，缺的在 MainActivity 补上；
  只给自己域名的页面授权。
- [ ] **Step 7:** 跑 Step 2 的命令，Expected: PASS；`cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全过。
- [ ] **Step 8:** 真机检查：附件按钮能拍照、选照片、选文件；在开发者工具里调 `getUserMedia({ audio: true })` 和
  `navigator.geolocation.getCurrentPosition` 会弹系统权限并拿到结果；外部链接开浏览器；飞行模式打开 App 看到「连不上服务器」，联网后点重试回到聊天；切深浅色时状态栏跟着变；
  顶部栏、底部标签栏、输入框不被状态栏、手势条、键盘挡住。
- [ ] **Step 9:** Commit：`Mobile: navigation rules, offline page, permissions, system bars and safe areas`。

### Task 3: 后端原生推送通道（设备表、接口、FCM、已读同步）

**Files:**
- Create: `backend/src/main/resources/db/migration/V12__native_push_devices.sql`
- Create: `backend/src/main/java/app/chat/notification/internal/NativePushGateway.java`、`NativePushDispatcher.java`、`FcmPushGateway.java`、`GoogleServiceAccount.java`
- Modify: `NotificationRepository.java`、`NotificationController.java`、`PushNotifier.java`、`application.yml`（`chat.push.fcm.credentials-file`，环境变量 `FCM_CREDENTIALS_FILE`，默认 `./data/fcm-service-account.json`）
- Modify: `backend/src/main/java/app/chat/conversation/MessageEvents.java`（加 `ConversationRead`）、`conversation/internal/ConversationService.java`（`markRead` 成功后发事件）
- Test: `backend/src/test/java/app/chat/notification/…`（`RecordingNativePushGateway`，仿 `RecordingPushGateway`）
- Modify: `docs/api/openapi.yaml`、`docs/events.md`

**Interfaces:**
- Produces（表）: `native_push_devices(id uuid pk, user_id uuid not null references users, provider text not null check (provider in ('fcm','hms')), token text not null unique, app_version text, created_at timestamptz not null, last_used_at timestamptz)`，`user_id` 建索引。
- Produces（接口）:
  - `POST /api/notifications/devices` body `{ provider: 'fcm' | 'hms', token: string (≤ 4096), appVersion?: string (≤ 40) }` → 204。按 token upsert，token 已在别人名下时移到当前用户。
  - `POST /api/notifications/devices/remove` body `{ token }` → 204（只删当前用户名下的）。
- Produces（事件）: `MessageEvents.ConversationRead(UUID conversationId, UUID userId, long lastReadSeq)`。
- Produces（Java）:
  ```java
  public interface NativePushGateway {
      record Device(UUID id, UUID userId, String provider, String token) {}
      enum Kind { MESSAGE, READ }
      /** data 全是字符串；collapseKey 同一个会话的旧消息被新的替换 */
      record NativePush(Kind kind, Map<String, String> data, String collapseKey, boolean urgent) {}
      String provider();               // "fcm" / "hms"
      boolean configured();            // 没有密钥时 false，不发
      PushGateway.Outcome send(Device device, NativePush push);
  }
  ```
  `NativePushDispatcher` 收所有 `NativePushGateway` bean，按 `device.provider()` 分发，`configured()` 为 false 的跳过。
- 推送数据：新消息 `type=message` 加上 `PushNotifier.payload(...)` 的全部字段（值转字符串，`mention` 为 `"true"/"false"`）；
  已读 `type=read`、`conversationId`、`seq`。collapseKey：新消息 `conversationId`，已读 `read-<conversationId>`。

- [ ] **Step 1: Write the failing tests**
  - 登记：A 登记 token T → 表里一行属于 A；B 登记同一个 T → 属于 B，A 名下没有；A 调 remove T 不影响 B；provider 不是 fcm/hms → 400；未登录 → 401。
  - 新消息：A 给 B 发私聊，B 有一个 fcm 设备 → `RecordingNativePushGateway` 收到一条 MESSAGE，`data.type == "message"`、`data.url == "/chat/c/<id>"`、urgent 为 true；
    B 设为不通知 / 在免打扰时段 → 不发（和浏览器推送同一套规则，复用现有测试的场景）。
  - 网关回 GONE → 设备行被删；SENT → `last_used_at` 更新。
  - 已读：B 在电脑上 markRead → B 的原生设备收到一条 READ，`data.seq` 是新的已读序号；B 没有原生设备时什么也不发；已读序号没前进时不发。
  - `FcmPushGateway`：凭证文件不存在 → `configured()` false；用测试私钥签的 JWT 头是 `RS256`、claim 里 `scope` 是
    `https://www.googleapis.com/auth/firebase.messaging`、`aud` 是 `https://oauth2.googleapis.com/token`；HTTP 404 或错误码 `UNREGISTERED` → GONE，5xx → FAILED（用本地假 HTTP 服务器或可替换的 `HttpClient` 测）。
  - `ModularityTests` 仍然通过。
- [ ] **Step 2:** `cd backend; ./gradlew test --tests '*Native*' --tests '*Fcm*'`，Expected: FAIL（编译错误）。
- [ ] **Step 3:** 写 V12 脚本、仓库方法（`saveDevice`、`removeDevice(userId, token)`、`devices(Collection<UUID>)`、`touchDevice`、`deleteDevice`）、接口。
- [ ] **Step 4:** `ConversationService.markRead` 在已读序号前进时发 `ConversationRead`（只在 `ifPresent` 分支里）。
- [ ] **Step 5:** `PushNotifier`：`deliver` 末尾对 `repository.devices(wanted)` 逐个发 MESSAGE；新加 `@TransactionalEventListener void on(ConversationRead)`，
  在同一个虚拟线程执行器上对这个用户的设备发 READ。`sendTest` 也发给原生设备（`type=message`、`url=/profile`）。
- [ ] **Step 6:** `GoogleServiceAccount` 读服务账号 JSON（`project_id`、`client_email`、`private_key` PKCS8），JDK 的 `Signature("SHA256withRSA")` 签 JWT，
  换来的 access token 缓存到过期前 5 分钟。`FcmPushGateway` 发 `POST https://fcm.googleapis.com/v1/projects/{projectId}/messages:send`，
  body `{ message: { token, data, android: { priority: urgent ? "HIGH" : "NORMAL", collapse_key } } }`（只发 data 消息，外壳自己画通知）。
  `chat.push.allowed-hosts` 加 `fcm.googleapis.com`、`oauth2.googleapis.com`。日志只记状态码和错误码。
- [ ] **Step 7:** 跑 Step 2 的命令再跑 `./gradlew test`，Expected: 全部 PASS。
- [ ] **Step 8:** openapi 加两个接口；events.md 加「原生推送（安卓）」一节写两种数据消息的字段。
- [ ] **Step 9:** Commit：`Backend: native push devices, FCM gateway, read sync`。

### Task 4: 后端华为推送网关

**Files:**
- Create: `backend/src/main/java/app/chat/notification/internal/HmsPushGateway.java`
- Modify: `application.yml`（`chat.push.hms.app-id`、`chat.push.hms.client-secret`，环境变量 `HMS_APP_ID`、`HMS_CLIENT_SECRET`；开发时也可从 `./data/hms.properties` 读）
- Test: `HmsPushGatewayTest.java`

**Interfaces:**
- Consumes: Task 3 的 `NativePushGateway`、`NativePush`。
- Produces: `provider()` 返回 `"hms"` 的网关。

- [ ] **Step 1: Write the failing tests**：没配 app id → `configured()` false；取 token 请求是 `grant_type=client_credentials` 发到 `https://oauth-login.cloud.huawei.com/oauth2/v3/token`；
  MESSAGE 发出的 body 带 `message.android.notification`（标题、正文、`click_action` 打开 App 并带 `url`、`tag` = conversationId）和 `data`；
  READ 只发 data；华为返回 token 无效的错误码 → GONE（错误码按华为 Push Kit 服务端文档核对后写进测试）；5xx → FAILED。
- [ ] **Step 2:** `./gradlew test --tests '*Hms*'`，Expected: FAIL。
- [ ] **Step 3:** 实现。新消息用华为的「通知消息」（系统代为显示，华为手机杀后台时也能到达）；已读用「透传消息」，到不了就算了（ledger 记这条取舍）。
  allowed-hosts 加 `oauth-login.cloud.huawei.com`、`push-api.cloud.huawei.com`。
- [ ] **Step 4:** `./gradlew test`，Expected: PASS。
- [ ] **Step 5:** Commit：`Backend: Huawei Push Kit gateway`。

### Task 5: 外壳推送 + 网页登记、退出、通知设置、点通知、随已读清掉

**Files:**
- Create: `mobile/android/app/src/main/java/app/chat/mobile/push/PushProviders.java`、`FcmService.java`（`FirebaseMessagingService`）、`HmsService.java`（`HmsMessageService`）、`MessageNotifications.java`、`PushData.java`
- Create: `mobile/android/app/src/test/java/app/chat/mobile/push/PushDataTest.java`
- Modify: `mobile/android/app/build.gradle`（Firebase、HMS 依赖和插件；没有配置文件时构建不失败，只是该家推送不可用）、`AndroidManifest.xml`（`POST_NOTIFICATIONS`）、`ChatShellPlugin.java`
- Create: `frontend/src/native/useNativeIntegration.ts`（登记 token、监听 navigate、监听 token 刷新）
- Modify: `frontend/src/api/account.ts`（`useLogout` 先删原生 token）、`frontend/src/notifications/NotificationSettings.tsx`（App 里显示原生推送状态）、
  `frontend/src/chat/MessageList.tsx`（markRead 后 `native?.clearNotifications`）、`frontend/src/app/AppShell.tsx`（挂上 `useNativeIntegration`）、i18n 两份
- Modify: `docs/runbook.md`（「Firebase 和华为推送设置」：用户在控制台的每一步、两个包名、配置文件放哪、服务端密钥怎么上服务器）

**Interfaces:**
- Consumes: Task 3 接口 `POST /api/notifications/devices`、`/devices/remove`；Task 2 的 `bridge.ts`。
- Produces（加到 `ChatNativeBridge`，全部可选）:
  ```ts
  getPushToken?(): Promise<{ provider: 'fcm' | 'hms'; token: string } | { provider: 'none'; reason: 'no-services' | 'denied' | 'not-configured' }>
  addListener(event: 'pushToken', cb: (e: { provider: 'fcm' | 'hms'; token: string }) => void): Promise<{ remove(): void }>
  clearNotifications?(options: { conversationId: string }): Promise<void>
  ```
- Produces（Java）: `PushData.parse(Map<String,String>) → PushData`（`kind`、`conversationId`、`url`、`title`、`body`、`seq`、`mention`），非法数据返回 null。

- [ ] **Step 1: Write the failing tests**
  - `PushDataTest`：`type=message` 完整字段解析出 url / title；缺 `url` 或 url 不是 `/` 开头 → null（防止通知点开外部地址）；`type=read` 解析出 seq；未知 type → null。
  - vitest：`useNativeIntegration` 在 `native` 为 undefined 时什么也不做；有 native 且 `getPushToken` 返回 fcm token 时 POST 一次 `/api/notifications/devices`；
    `navigate` 事件让路由跳到给的路径，非 `/` 开头的忽略；`useLogout` 在 App 里先调 `/devices/remove` 再 logout，remove 失败也继续退出。
  - vitest：通知设置在 App 里、`pushProvider` 为 `none` 时显示「这台手机没有谷歌或华为推送服务，App 关着时收不到通知」（中英文）。
- [ ] **Step 2:** `./gradlew testProdDebugUnitTest`、`npx vitest run`，Expected: 新测试 FAIL。
- [ ] **Step 3:** 外壳：`PushProviders` 用 `GoogleApiAvailability` / `HuaweiApiAvailability` 选家；`getPushToken` 先请求通知权限（安卓 13+），再取 token。
  `MessageNotifications`：每个会话一个通知（tag = conversationId），点开带 `url` 打开 MainActivity，插件发 `navigate`；
  App 在前台时（`ProcessLifecycleOwner` 是 STARTED）不弹 MESSAGE；READ 取消该会话的通知；通知渠道两个：「消息」和「@我」。
  `clearNotifications` 取消那个会话的通知。
- [ ] **Step 4:** 网页：`useNativeIntegration` 在登录后登记 token、监听 `pushToken` 刷新重新登记、监听 `navigate`；`useLogout` 在 `disablePush()` 旁边加原生 token 删除；
  `MessageList` markRead 之后调 `native?.clearNotifications?.({ conversationId })`；`NotificationSettings` 在 App 里隐藏浏览器推送的开关，显示原生状态和「发送测试通知」。
- [ ] **Step 5:** 跑 Step 2 的命令和前端全套检查，Expected: PASS。
- [ ] **Step 6:** 真机（需要用户按 runbook 配好 Firebase；华为机需要华为配置）：App 关着时收到私聊通知，点开进那个会话；App 开着不弹；在电脑上读完，手机上的通知消失；
  退出登录后再发消息，手机收不到；换另一个账号登录后收到的是新账号的。
- [ ] **Step 7:** Commit：`Mobile: FCM and Huawei push, clear on read`。

### Task 6: 打开 App 时验证身份

**Files:**
- Create: `mobile/android/app/src/main/java/app/chat/mobile/lock/AppLock.java`、`LockPolicy.java`、`LockActivity.java`（或 MainActivity 里的全屏覆盖层）
- Create: `mobile/android/app/src/test/java/app/chat/mobile/lock/LockPolicyTest.java`
- Modify: `ChatShellPlugin.java`、`MainActivity.java`
- Create: `frontend/src/native/AppLockSetting.tsx`（个人资料页通知设置下面，只在 App 里显示）、测试
- Modify: `frontend/src/profile/ProfilePage.tsx`、i18n 两份

**Interfaces:**
- Produces（Java）: `LockPolicy.shouldLock(boolean enabled, long backgroundedAtMillis, long nowMillis, int afterSeconds, boolean coldStart): boolean`
- Produces（TS，可选）:
  ```ts
  getLockSettings?(): Promise<{ enabled: boolean; afterSeconds: 0 | 60 | 300 | 900; available: boolean }>
  setLockSettings?(o: { enabled: boolean; afterSeconds: 0 | 60 | 300 | 900 }): Promise<{ enabled: boolean; afterSeconds: number }>
  ```
  打开（enabled 从 false 变 true）时外壳先验证一次，验证失败返回原值。

- [ ] **Step 1: Write the failing tests**
  - `LockPolicyTest`：关着永远不锁；冷启动且开着 → 锁；后台 59 秒、设定 60 秒 → 不锁；60 秒 → 锁；设定 0（立即）后台 1 秒 → 锁；手机时间往回调（now < backgroundedAt）→ 锁。
  - vitest：浏览器里不渲染设置；App 里显示开关和四个时间选项，默认 1 分钟；`available` 为 false 时开关禁用并显示「这台手机没有设置锁屏」。
- [ ] **Step 2:** 跑两边测试，Expected: FAIL。
- [ ] **Step 3:** 实现：`BiometricPrompt` 允许 `BIOMETRIC_STRONG | DEVICE_CREDENTIAL`；设置存 `SharedPreferences`；开着时 `FLAG_SECURE`（最近任务里看不到内容）。
  `onStop` 记后台时间，`onStart` 按 `LockPolicy` 决定是否先盖上锁屏；锁屏盖住 WebView（WebView 可以在下面加载，但看不见、不能点），验证取消时留在锁屏（「解锁」按钮再试）。
- [ ] **Step 4:** 网页设置组件和 i18n。
- [ ] **Step 5:** 两边测试 PASS，前端全套检查通过。
- [ ] **Step 6:** 真机：开启后冷启动要验证；后台 30 秒回来不验证、2 分钟回来验证（设定 1 分钟）；最近任务里是空白；取消验证看不到聊天。
- [ ] **Step 7:** Commit：`Mobile: app lock with fingerprint or screen lock`。

### Task 7: 分享进来

**Files:**
- Create: `mobile/android/app/src/main/java/app/chat/mobile/share/SharedItems.java`、`SharedItemsTest.java`
- Modify: `AndroidManifest.xml`（`ACTION_SEND` / `ACTION_SEND_MULTIPLE`，`text/*`、`image/*`、`*/*`）、`ChatShellPlugin.java`
- Create: `frontend/src/native/SharePage.tsx`（路由 `/share`）、`frontend/src/native/shareDraft.ts`、测试
- Modify: `frontend/src/app/router.tsx`、`frontend/src/app/mobile/screens.ts`（`/share` 是子页面，返回 `/chat`）、会话输入框接收草稿（`chat/` 里的输入框组件）、i18n 两份

**Interfaces:**
- Produces（TS，可选）:
  ```ts
  type SharedItem = { kind: 'text'; text: string } | { kind: 'file'; name: string; type: string; size: number; base64: string }
  takeSharedItems?(): Promise<{ items: SharedItem[]; tooLarge: string[] }>   // 取一次就清空
  ```
  分享进来时外壳发 `navigate` 到 `/share`。单个文件超过 25 MB（后端 `max-file-size`）不传内容，名字放进 `tooLarge`。
- Produces（TS）: `shareDraft.ts` 的 `setShareDraft(conversationId, draft: { text: string; files: File[] })`、`takeShareDraft(conversationId)`（内存里，一次性）。

- [ ] **Step 1: Write the failing tests**
  - `SharedItemsTest`：`EXTRA_TEXT` → 一条 text；多个 `EXTRA_STREAM` → 多条 file；超过 25 MB 的进 `tooLarge`；最多 10 个文件，多的忽略并记数。
  - vitest：`/share` 列出最近的聊天和频道（按最近时间），能按名字搜；选一个后跳到那个会话，输入框里是分享的文字、附件栏里是文件，没有自动发送；
    没有分享内容时（直接打开 `/share`）回到 `/chat`；`tooLarge` 非空时提示「有 N 个文件超过 25 MB，没有带上」。
- [ ] **Step 2:** 跑测试，Expected: FAIL。
- [ ] **Step 3:** 实现外壳读 intent（冷启动和 `onNewIntent` 都处理），网页页面和输入框接草稿（复用现有附件上传流程，不新写上传）。
- [ ] **Step 4:** 测试 PASS，前端全套检查通过。
- [ ] **Step 5:** 真机：从相册分享两张图、从浏览器分享链接、从文件管理器分享 PDF，都能选会话并发出。
- [ ] **Step 6:** Commit：`Mobile: share text and files into a chat`。

### Task 8: App Links

**Files:**
- Create: `frontend/public/.well-known/assetlinks.json`（正式版和开发版两个包名，各自签名证书的 SHA-256 指纹）
- Modify: `AndroidManifest.xml`（`autoVerify` 的 https intent-filter，host `chat.kunzzgroup.com`，路径 `/chat`、`/t/`、`/set-password`、`/join` 等站内页面）、`ChatShellPlugin.java`、`deploy/Caddyfile`（`/.well-known/assetlinks.json` 用 `application/json` 且不走 `index.html` 回退）

**Interfaces:**
- Consumes: Task 2 的 `navigate` 事件、`UrlPolicy.isOwn`。

- [ ] **Step 1: Write the failing test**：`UrlPolicyTest` 加 `UrlPolicy.pathForAppLink(Uri, appOrigin)`：自己域名的链接返回 path+query+hash，别的域名返回 null。
- [ ] **Step 2:** 跑测试 FAIL → 实现 → PASS。
- [ ] **Step 3:** 冷启动带链接时直接加载那个地址；App 开着时发 `navigate`。
- [ ] **Step 4:** 部署后（或用 `adb shell pm verify-app-links --re-verify app.chat.mobile`）真机：邮件里的会话链接、设密码链接在 App 里打开。
  `adb shell pm get-app-links app.chat.mobile` 显示 verified。
- [ ] **Step 5:** Commit：`Mobile: open chat links in the app`。

### Task 9: 来电界面底子

**Files:**
- Create: `mobile/android/app/src/main/java/app/chat/mobile/call/IncomingCall.java`、`CallPayload.java`、`CallPayloadTest.java`、来电全屏 Activity
- Modify: `FcmService.java`、`HmsService.java`（`type=call` 交给 `IncomingCall`）、`AndroidManifest.xml`（`USE_FULL_SCREEN_INTENT`）、`ChatShellPlugin.java`
- Modify: `frontend/src/native/bridge.ts`（类型）、`docs/events.md`（来电数据消息字段，标明「后端还不发，项目 3 接上」）

**Interfaces:**
- Produces（TS，可选）:
  ```ts
  addListener(event: 'call', cb: (e: { action: 'accept' | 'decline'; callId: string; conversationId: string }) => void): Promise<{ remove(): void }>
  debugIncomingCall?(o: { callerName: string }): Promise<void>   // 只有开发版有
  ```
- Produces（Java）: `CallPayload.parse(Map<String,String>)`，缺 `callId` 或 `conversationId` 返回 null。

- [ ] **Step 1: Write the failing test**：`CallPayloadTest` 完整字段解析；缺字段 null；`callerName` 超长截断到 80 字。
- [ ] **Step 2:** FAIL → 实现：高优先级通知 + 全屏 intent（锁屏时直接亮屏显示来电，带接听 / 拒绝），30 秒没接自动消失；接听打开 App 并发 `call` 事件（accept），拒绝发 decline。→ PASS。
- [ ] **Step 3:** 开发版的个人资料页底部加一个只在 `getInfo().dev` 为 true 时显示的「模拟来电」按钮（i18n 两份）。
- [ ] **Step 4:** 真机（开发版）：锁屏时模拟来电亮屏显示；接听回到 App；拒绝消失。
- [ ] **Step 5:** Commit：`Mobile: incoming call screen groundwork`。

### Task 10: 自更新、下载入口、签名打包、上线文件

**Files:**
- Create: `mobile/android/app/src/main/java/app/chat/mobile/update/UpdateCheck.java`、`UpdateDecision.java`、`UpdateDecisionTest.java`、`ApkInstaller.java`
- Modify: `AndroidManifest.xml`（`REQUEST_INSTALL_PACKAGES`、FileProvider）、`ChatShellPlugin.java`
- Create: `mobile/scripts/release.mjs`（`npm run dist`：读 `package.json` 版本 → `./gradlew assembleProdRelease` → 拷到 `mobile/release/Chat-<版本>.apk` → 写 `latest.json` 含 sha256）
- Modify: `deploy/Caddyfile`（`handle_path /android/*`，`latest.json` 不缓存，`.apk` 用 `application/vnd.android.package-archive`）、`deploy/compose.prod.yml`（`../data/android:/srv-android:ro`）
- Create: `frontend/src/native/DownloadAppLink.tsx`（安卓手机浏览器里、不在 App 里、`/android/latest.json` 存在时显示「下载安卓 App」）、测试；放在 `/more` 和登录页
- Modify: `docs/runbook.md`（发布安卓新版本；keystore 生成、存放、备份；首次安装要允许「安装未知应用」的说明）、`mobile/README.md`

**Interfaces:**
- Produces（Java）: `UpdateDecision.decide(int currentCode, int latestCode, int minCode): Decision`，`enum Decision { NONE, OPTIONAL, REQUIRED }`。

- [ ] **Step 1: Write the failing tests**
  - `UpdateDecisionTest`：current ≥ latest → NONE；min ≤ current < latest → OPTIONAL；current < min → REQUIRED；清单字段缺失或格式错 → NONE（不因为清单坏了挡住用户）。
  - vitest：`DownloadAppLink` 在 App 里不显示；桌面 UA 不显示；安卓 UA 且清单 200 时显示，链接到清单里的 `url`；清单 404 不显示。
- [ ] **Step 2:** FAIL → 实现 → PASS。
- [ ] **Step 3:** 外壳：打开时、后台回来超过 4 小时时读 `<appOrigin>/android/latest.json`；OPTIONAL 弹原生对话框「有新版本」（更新 / 稍后，稍后到下次打开前不再问）；
  REQUIRED 盖住整个 App，只有「更新」。下载到 App 自己的缓存目录，核对 sha256，不对就删掉报错；没有安装权限时带用户去系统设置，回来后继续。
- [ ] **Step 4:** 用户在本机生成 keystore（命令写进 runbook，放在仓库外面并备份，密码不写进任何文件）；`release.mjs` 从环境变量读 keystore 路径和密码。
- [ ] **Step 5:** 本机测：装 0.1.0，服务器（或本地 Caddy）放 0.2.0 清单，打开后提示更新并装上；把 `minVersionCode` 调高后旧版被挡住。
- [ ] **Step 6:** Commit：`Mobile: self-update, download link and release script`。

### Task 11: 文档、CI、收尾

**Files:**
- Create: `docs/adr/0020-android-app-shell.md`（像 ADR-0013：Capacitor 加载线上网页、单插件窄接口、原生画面只有四个、内部分发和自更新）
- Create: `docs/adr/0021-native-push.md`（补充 ADR-0016：设备表、按家分网关、FCM data 消息 / 华为通知消息、已读同步、密钥位置）
- Modify: `.github/workflows/ci.yml`（新 job `mobile`：装 JDK 和 Android SDK，`./gradlew testProdDebugUnitTest assembleDevDebug`，没有 Firebase / 华为配置文件也要能编过）
- Modify: `CHANGELOG.md`「未发布」、`CLAUDE.md`（「代码在哪」加 `mobile/`；「踩过的坑」加：CSP 退路、配置文件不提交、keystore 备份、局域网开发版地址、华为推送）、`README.md`

- [ ] **Step 1:** 写两份 ADR、CHANGELOG、CLAUDE.md、README。
- [ ] **Step 2:** CI job；本地 `cd mobile/android; ./gradlew testProdDebugUnitTest assembleDevDebug` 通过。
- [ ] **Step 3:** 全套检查：`cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run`、`cd backend; ./gradlew test`、`npm run e2e`（确认浏览器和桌面版行为没变）。Expected: 全过。
- [ ] **Step 4:** Commit：`Docs: Android app shell and native push ADRs, CI job`。
