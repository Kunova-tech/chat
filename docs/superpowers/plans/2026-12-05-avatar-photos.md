# 头像照片：实施计划（计划 B / 3）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 员工能上传、删除自己的头像照片，同公司的人到处看到照片（没有或加载失败时退回名字缩写），超级管理员能删掉不合适的照片。

**Architecture:** 照片处理（认文件头、转正方向、缩成 256×256 JPEG、去掉元数据）从 `file.internal.Images` 挪到 `shared.image`，identity 和 file 都能用，不产生模块循环
（identity → file → conversation → team → identity 会成环）。照片存在 identity 自己的 `AvatarStorage`（`chat.avatars.root`），`users.avatar_key` 记当前文件，
地址 `/api/users/{id}/avatar/{版本}` 带版本、长期缓存。换照片发 `ProfileChanged`，realtime 推 `user.updated`（带头像地址）。

**Tech Stack:** 同计划 A；前端裁剪用 canvas，不加新依赖。

**Spec:** `docs/superpowers/specs/2026-12-05-company-approval-signup-design.md`（「头像照片」一节）

**依赖:** 计划 A 做完（`users.company_id`、`UserSummary.companyId`、`AdminAccess`、`AdminActions`、员工列表）。

## Global Constraints

- 计划 A 的 Global Constraints 全部适用（不提交、Flyway 只加新脚本、404/403 规则、前端风格、中英文案、检查命令）。
- 上传：浏览器接受 JPG、PNG、WebP，最大 10 MB；浏览器里裁成正方形，canvas 导出 512×512 JPEG（质量 0.9）上传。服务器只认 JPEG / PNG（认文件头，不看扩展名和 Content-Type），最大 10 MB，
  像素不超过 `MAX_PIXELS`（5000 万），重新编码成 256×256 JPEG，不带任何元数据。
- 谁能拿到照片：同公司的已登录员工；别家公司、地址里的版本不是当前版本、没有照片 → 一律 404。
- 照片文件在 `backend/data/avatars/`（`chat.avatars.root`，环境变量 `CHAT_AVATARS_ROOT`，测试里 `build/test-avatars`）。换照片、删照片后旧文件在事务提交后删掉。
- 不把文件名、照片内容写进日志。

## Review Focus

1. **改了扩展名的文件**（比如把 GIF、PDF、HTML 改名成 `.jpg`）：400 `invalid_image`，什么都不存。（Task 2 测试 `fakeJpegIsRejected`）
2. **手机竖拍的照片**（EXIF 方向 6）：存下来的头像是正的。服务器照旧按 EXIF 转正，前端 canvas 导出前用 `createImageBitmap(file, { imageOrientation: 'from-image' })` 解码。（Task 1 测试 `squareJpegHonoursOrientation`）
3. **旧地址**：别人浏览器里缓存着上一张照片的地址，换照片后请求旧地址 → 404，前端退回缩写，等 `user.updated` 带来新地址。（Task 2 测试 `oldVersionIs404`、Task 4 测试 `falls back when the image fails`）
4. **连续快速换照片**：每次都生成新版本、只留最新一个文件，磁盘上不留旧文件。（Task 2 测试 `replacingDeletesOldFile`）
5. **超大像素的小文件**（解压炸弹，例如 20000×20000 的 PNG）：400 `invalid_image`，不把内存撑爆。（Task 1 测试 `hugePixelCountIsRejected`）

---

### Task 1: 把图片处理挪到 shared，加正方形头像

**Files:**
- Move: `backend/src/main/java/app/chat/file/internal/Images.java` → `backend/src/main/java/app/chat/shared/image/Images.java`（改成 `public final class`，方法 `public static`）
- Move: `backend/src/test/java/app/chat/file/internal/ImagesTests.java` → `backend/src/test/java/app/chat/shared/image/ImagesTests.java`
- Modify: `backend/src/main/java/app/chat/file/internal/AttachmentService.java`（改 import）

**Interfaces:**
- Produces: `public static byte[] Images.squareJpeg(InputStream in, Size size, int orientation, int side) throws IOException`：转正方向后取中间的正方形，缩到 `side`×`side`，写 JPEG（质量 0.85，`null` 元数据）；
  `size` 为 null 或像素超过 `MAX_PIXELS` → `IllegalArgumentException`。现有方法（`sniff`、`size`、`exifOrientation`、`thumbnail`…）签名不变。

- [ ] **Step 1: 挪文件**，跑 `cd backend; ./gradlew test --tests '*ImagesTests' --tests '*FileFlowTests' --tests '*ModularityTests'` → 全过（只是挪位置）。
- [ ] **Step 2: 在 `ImagesTests` 加测试**：
  - `squareJpegIsSquare`：300×200 的 PNG → 结果是 256×256、`sniff` 为 `image/jpeg`。
  - `squareJpegHonoursOrientation`：一张左半红右半蓝、EXIF 方向 6 的 JPEG → 结果上半是红（转正后）。
  - `squareJpegHasNoMetadata`：结果里找不到 `Exif` 字节。
  - `hugePixelCountIsRejected`：`Size(20000, 20000)` → `IllegalArgumentException`。
- [ ] **Step 3: 跑测试，确认失败。**
- [ ] **Step 4: 实现 `squareJpeg`**（复用 `thumbnail` 里的下采样和 `orient`）。
- [ ] **Step 5: 跑全部后端测试** → 全过。

### Task 2: 头像接口、存储和推送

不加 Flyway 脚本：`users.avatar_key` 在 V2 里已经有了。

**Files:**
- Create: `backend/src/main/java/app/chat/identity/internal/AvatarStorage.java`、`AvatarService.java`、`AvatarController.java`
- Modify: `UserRow.java`、`UserRepository.java`（`avatar_key` 加进 COLUMNS，加 `setAvatarKey`）、`backend/src/main/java/app/chat/identity/UserSummary.java`、`UserEvents.java`、`JdbcUserDirectory.java`、`Dtos.java`（`Me` 加 `avatarUrl`）、
  `AdminController.java`、`AdminDtos.java`（员工加 `avatarUrl`）、`backend/src/main/java/app/chat/team/internal/TeamDtos.java`、`TeamService.java`（`Member` 加 `avatarUrl`）、
  `backend/src/main/java/app/chat/realtime/internal/ProfilePusher.java`、`backend/src/main/java/app/chat/notification/internal/PushNotifier.java`、`application.yml`、
  `backend/src/test/java/app/chat/support/IntegrationTest.java`（`chat.avatars.root=build/test-avatars`）、`docs/api/openapi.yaml`、`docs/events.md`
- Test: `backend/src/test/java/app/chat/identity/AvatarTests.java`；改 `backend/src/test/java/app/chat/notification/internal/PushRulesTests.java`

**Interfaces:**
- Consumes: `Images.sniff/size/exifOrientation/squareJpeg`（Task 1）、`AdminAccess.requireSuperadmin`、`AdminActions.record`（计划 A）。
- Produces:
  - `avatar_key` 格式 `<userId>-<10 位小写十六进制>.jpg`；`AvatarStorage`：`void put(String key, byte[] jpeg)`（先写临时文件再改名）、`InputStream open(String key)`、`void delete(String key)`（没有不报错）；key 不合格式 → `IllegalArgumentException`。
  - `static String AvatarService.url(UUID userId, String avatarKey)` → `/api/users/{userId}/avatar/{10 位十六进制}`，key 为 null 时返回 null。
  - `UserSummary(UUID id, String displayName, String email, String locale, UUID companyId, String avatarUrl)`；`Me` 加 `String avatarUrl`；团队 `Member` 加 `String avatarUrl`；员工列表项加 `String avatarUrl`。
  - `ProfileChanged(UUID userId, String displayName, String locale, String theme, boolean nameChanged, String avatarUrl, boolean avatarChanged)`；
    `ProfilePusher`：`nameChanged || avatarChanged` 时推 `user.updated {userId, displayName, avatarUrl}` 给同团队的人；`me.updated` 加 `avatarUrl`。
  - 接口：
    - `PUT /api/me/avatar`（multipart 字段 `file`）→ 200 `{avatarUrl}`；不是 JPEG/PNG 或解不开 → 400 `invalid_image`；超过 10 MB → 413 `file_too_large`；每人每小时 20 次（沿用 `AttachmentService` 用的那个 `RateLimiter`，键 `avatar:<userId>`），超了 429。
    - `DELETE /api/me/avatar` → 204。
    - `GET /api/users/{userId}/avatar/{version}` → `image/jpeg`；响应头照 `FileController.serve`：`X-Content-Type-Options: nosniff`、`Content-Security-Policy: sandbox; default-src 'none'`、`Cache-Control: private, max-age=31536000, immutable`。
    - `DELETE /api/admin/employees/{id}/avatar` → 204，记 `admin_actions` 的 `delete_avatar`；别家公司 → 404 `employee_not_found`。
  - 通知：`PushNotifier.payload(...)` 多一个参数 `String senderAvatarUrl`，payload 加 `senderId`、`senderAvatarUrl`（可以为 null）。

- [ ] **Step 1: 写 `AvatarTests`**（`png(w,h)` 照 `FileFlowTests` 的写法）：
  - `uploadAndFetch`：上传 512×512 PNG → 200，`avatarUrl` 形如 `/api/users/{id}/avatar/xxxxxxxxxx`；同公司同事 GET → 200、`image/jpeg`、图片 256×256、带上面三个响应头；`/api/me` 和团队成员列表里有同样的 `avatarUrl`。
  - `otherCompanyIs404`：别家公司员工 GET → 404；匿名 → 401。
  - `fakeJpegIsRejected`：一段 GIF 字节、一段 `<html>` 文本，文件名 `a.jpg`、类型 `image/jpeg` → 400 `invalid_image`；`users.avatar_key` 仍为空；`build/test-avatars` 里没有新文件。
  - `tooLargeIs413`：10 MB + 1 字节 → 413。
  - `oldVersionIs404`：上传两次，第一次的地址 → 404，第二次 → 200。
  - `replacingDeletesOldFile`：上传两次后磁盘上这个人只有一个文件。
  - `deleteFallsBack`：`DELETE /api/me/avatar` → 204，`avatarUrl` 为 null，旧地址 404，文件没了。
  - `superadminRemovesPhoto`：超级管理员删员工照片 → 204，记了 `delete_avatar`；别家公司的超级管理员删 → 404。
  - `changeReachesTeammates`：同事连着 STOMP，上传后收到 `user.updated`，`avatarUrl` 是新地址；自己的另一台设备收到 `me.updated` 带 `avatarUrl`。
- [ ] **Step 2: 改 `PushRulesTests.payloadNamesTheSenderAndChannel`**：多传 `senderAvatarUrl`，断言 payload 的 `senderId`、`senderAvatarUrl`。
- [ ] **Step 3: 跑测试，确认失败。**
- [ ] **Step 4: 实现**（处理顺序照 `AttachmentService.upload`：读进内存 ≤ 10 MB → `sniff` 只放行 `image/jpeg`、`image/png` → `size` → `exifOrientation` → `squareJpeg(…, 256)` → `put` → 更新 `avatar_key` → 提交后删旧文件，照 `AttachmentService.deleteAfterCommit` 的写法）。
  openapi 加四个接口和 `avatarUrl` 字段；events.md 的 `user.updated`、`me.updated` 两行写上 `avatarUrl`，并写明「改名或换头像时发」。
- [ ] **Step 5: 跑全部后端测试** → 全过（含 `ModularityTests`）。

### Task 3: 前端：`Avatar` 显示照片，各处传地址

**Files:**
- Modify: `frontend/src/ui/Avatar.tsx`、`frontend/src/api/types.ts`（`Me`、`Member`、`user.updated`、`me.updated`、员工类型加 `avatarUrl`）、`frontend/src/chat/names.ts`（加 `avatarOf`）、`frontend/src/chat/realtime.ts:138`
- Modify（传 `src`）：`frontend/src/app/AppShell.tsx`、`chat/Composer.tsx`、`chat/ConversationList.tsx`、`chat/ConversationPage.tsx`、`chat/dialogs.tsx`、`chat/MessageItem.tsx`、`chat/MessageList.tsx`、
  `desktop/TitleBarSearch.tsx`、`search/SearchHitContent.tsx`、`teams/MembersPage.tsx`、`admin/EmployeesTab.tsx`（`teams/JoinPage.tsx` 的团队头像、`auth/ConversationPreview.tsx` 的演示头像不传）
- Test: `frontend/src/ui/Avatar.test.tsx`（新建）、`frontend/src/chat/realtime.test.ts`（有就加，没有新建）

**Interfaces:**
- Produces:
  - `Avatar({ name, seed, size, src }: { name: string; seed?: string; size?: number; src?: string | null })`：有 `src` 画 `<img alt="" loading="lazy">`（圆形、`object-fit: cover`），`onError` 后退回缩写；`src` 变了重新尝试。
  - `avatarOf(members: Map<string, Member>, userId: string | undefined): string | null`。私聊用对方的照片；小群和频道不用照片（照旧缩写 / 图标）。
  - `user.updated` 更新成员缓存里这个人的 `displayName` 和 `avatarUrl`；`me.updated` 更新 `useMe` 的 `avatarUrl`。

- [ ] **Step 1: 写测试**：
  - `Avatar.test.tsx`：`shows the photo when given`（有 `img`，`src` 对）；`falls back when the image fails`（触发 `error` 事件后显示缩写 `HS`）；`retries when src changes`。
  - realtime：`user.updated with avatarUrl updates members`（收到事件后 `avatarOf(map, id)` 是新地址）。
- [ ] **Step 2: 跑测试，确认失败**：`cd frontend; npx vitest run src/ui src/chat`。
- [ ] **Step 3: 实现**，各调用处传 `src`。
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 4: 前端：个人资料上传、裁剪、删除；管理后台删照片

**Files:**
- Create: `frontend/src/profile/AvatarEditor.tsx`、`frontend/src/profile/cropSquare.ts`、`frontend/src/profile/cropSquare.test.ts`
- Modify: `frontend/src/profile/ProfilePage.tsx`、`frontend/src/api/account.ts`（`uploadAvatar(blob)`、`deleteAvatar()`）、`frontend/src/api/admin.ts`（`deleteEmployeeAvatar(id)`）、`frontend/src/admin/EmployeesTab.tsx`、
  `frontend/src/styles/controls.css`（裁剪框）、`i18n/zh.ts`、`en.ts`、`frontend/src/profile/profile.test.tsx`、`frontend/src/admin/admin.test.tsx`

**Interfaces:**
- Produces:
  - `cropSquare.ts`：`clampOffset(view: { size: number }, image: { width: number; height: number }, zoom: number, offset: { x: number; y: number }) → { x: number; y: number }`（让图片始终盖满正方形框）、
    `minZoom(image, viewSize) → number`（短边刚好盖满）、`sourceRect(view, image, zoom, offset) → { sx, sy, sSize }`（画到 512×512 时从原图取哪一块）。纯函数，单测覆盖。
  - `AvatarEditor`：点头像或「换照片」→ 隐藏的 `<input type="file" accept="image/jpeg,image/png,image/webp">` → 超过 10 MB 或类型不对直接在页面上提示，不上传 →
    `ui/Dialog.tsx` 弹窗里一个正方形框（圆形遮罩预览），拖动移动、滑块和滚轮缩放（键盘：方向键移动、`+`/`-` 缩放）→「保存」→ `createImageBitmap(file, { imageOrientation: 'from-image' })` 画到 512×512 canvas → `toBlob('image/jpeg', 0.9)` → `uploadAvatar`。
    有照片时多一个「删除照片」（要确认）。上传中按钮显示进度状态，失败显示错误码对应的文字（`invalid_image`「这张图片打不开，换一张 JPG 或 PNG」、`file_too_large`「图片不能超过 10 MB」）。

- [ ] **Step 1: 写 `cropSquare.test.ts`**：
  - `minZoom` 对 1000×500 的图、300 的框 = 0.6。
  - `clampOffset` 把拖出边的偏移拉回（图片右边缘不能进到框里）。
  - `sourceRect` 在 zoom = minZoom、offset 居中时取原图中间 500×500。
- [ ] **Step 2: 在 `profile.test.tsx` 加**：`rejects files over 10 MB`（不发请求、显示提示）；`upload sends a jpeg`（mock `createImageBitmap` 和 `HTMLCanvasElement.prototype.toBlob`，保存后 `PUT /api/me/avatar` 的表单里 `file` 是 `image/jpeg`）；`delete asks first`。
  在 `admin.test.tsx` 加：`superadmin removes a photo`（有 `avatarUrl` 的员工行有「删除照片」，确认后发 `DELETE /api/admin/employees/{id}/avatar`）。
- [ ] **Step 3: 跑测试，确认失败。**
- [ ] **Step 4: 实现。**
- [ ] **Step 5: 跑前端全部检查** → 全过。

### Task 5: 桌面版系统通知用照片当图标

**Files:**
- Modify: `desktop/src/preload.ts:36`（`notify` 加 `icon?: string`）、`frontend/src/desktop/bridge.ts:15`（`DesktopNotice` 加 `icon?: string`）、`desktop/src/main.ts`（`notify` 处理）、
  `frontend/src/chat/realtime.ts:162`（收到 `notification` 事件后调 `desktop.notify` 的地方）
- Create: `frontend/src/desktop/notifyIcon.ts`
- Test: `frontend/src/desktop/notifyIcon.test.ts`

**Interfaces:**
- Produces:
  - `frontend/src/desktop/notifyIcon.ts`：`iconFor(url: string | null): Promise<string | undefined>`：同源 `fetch(url, { credentials: 'include' })` → `data:image/jpeg;base64,…`，按地址缓存最多 50 个；失败返回 `undefined`。
  - 主进程：`icon` 只接受以 `data:image/jpeg;base64,` 开头、长度不超过 200 000 的字符串，用 `nativeImage.createFromDataURL`；不合格或为空就用现在的应用图标。

- [ ] **Step 1: 写测试**：`iconFor` 成功时返回 `data:image/jpeg;base64,` 开头的字符串；同一个地址只 fetch 一次；fetch 失败返回 `undefined`；`null` 直接返回 `undefined`。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现**，通知事件里用 `payload.senderAvatarUrl`。`preload.ts` 和 `bridge.ts` 一起改（CLAUDE.md）。
- [ ] **Step 4: 检查**：前端全部检查；`cd desktop; npx tsc --noEmit`；按 CLAUDE.md 用 `CHAT_DESKTOP_DEBUG=1 npm run dev` 开开发版，用 e2e 的新账号（不是种子账号）给自己发私聊，看系统通知的图标是照片。

### Task 6: 文档和更新记录

**Files:**
- Modify: `CHANGELOG.md`、`CLAUDE.md`、`docs/runbook.md`

- [ ] **Step 1: CHANGELOG「未发布 · 新增」**：「个人资料里可以上传头像照片（JPG、PNG、WebP，拖动缩放选一块正方形），只有同公司的人看得到；超级管理员能删掉不合适的照片。桌面版通知也显示发消息人的照片。」
- [ ] **Step 2: CLAUDE.md「踩过的坑」**：头像在 `backend/data/avatars/`，图片处理在 `shared/image/Images.java`（identity 和 file 都用，放 file 里会成环）。runbook：正式环境挂载 `CHAT_AVATARS_ROOT`，和文件一起备份。
- [ ] **Step 3: 全部检查跑一遍**（后端、前端、e2e）→ 全过。
