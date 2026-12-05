# 一家公司、邮箱登录、设密码链接 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 登录只用邮箱和密码，去掉公司 ID、用户名、平台后台和临时密码；新人自己申请或者管理员直接添加，都靠邮件里的设密码链接进来；管理员能改任何员工的邮箱。

**Architecture:** 数据库结构不动（只放宽 `user_tokens.purpose` 的 CHECK，并清掉还没用掉的临时密码），所有人固定在 kunzz 公司里，
后端查询里的公司条件留着、取的永远是 kunzz。设密码链接复用 `user_tokens`（新的 purpose `set_password`），打开链接只读、提交才消耗。
前端跟着删掉公司、用户名、平台后台的页面，新加公开的设密码页和管理后台的「添加员工」「改邮箱」。

**Tech Stack:** Spring Boot 4 · Java 25 · JdbcClient · Flyway · Spring Session(Redis) · React · TypeScript · TanStack Query · Vitest · Playwright

**Spec:** `docs/superpowers/specs/2026-12-05-single-company-email-login-design.md`（先读它，计划按它写）

## Global Constraints

- 数据库只加新脚本 `V9__single_company.sql`，不改旧脚本，不删表和字段（用户选的做法 1）。
- 「本公司」就是 kunzz（`CompanyRepository.KUNZZ`）。新代码不再让任何人碰别的公司。
- 不是成员一律 404、权限不够 403（ADR-0010）；不把消息内容、邮箱、密码、链接里的 token 写进日志（ADR-0011）。
- 忘记密码、申请、设密码链接三个入口不泄露邮箱有没有账号、是什么状态。管理员接口可以说（`email_taken`、`application_pending`）。
- 设密码链接：有效 72 小时、只能用一次、新发一个旧的作废；打开（check）不消耗，提交（set）才消耗。重设密码链接照旧 1 小时。
- 真名规则不变：必填，去掉前后空格后 1–80 字，不能有控制字符（`Dtos.NO_CONTROL_CHARS`）；只有管理员能改。
- 邮箱一律先去前后空格、转小写（`AccountService.normalizeEmail`）。
- 接口的角色值保持 `superadmin` / `employee`（不改线上格式），界面文字一律叫「管理员」。
- 改了接口就在同一个任务里改 `docs/api/openapi.yaml`。
- 前端：不写分号、单引号、一行 120–130 字左右，不跑 prettier；注释和界面文字用中文大白话，`i18n/zh.ts` 和 `en.ts` 两份都改。
- 局域网 IP 不是安全上下文：不用 `crypto.randomUUID`、`navigator.clipboard`。
- **不提交**：项目规矩是用户要求时才提交、每次一个提交。每个任务结束只跑检查，不 `git commit`；全部做完由用户决定提交。
- 不跑 `deploy/dev/seed-accounts.mjs`，不用种子账号发消息。e2e 自己申请新账号。

## Review Focus

1. **邮箱的大小写和空格**：登录、申请、直接添加、改邮箱、忘记密码填 `  Ann@Example.TEST ` 都当作 `ann@example.test`。→ Task 3、Task 5 各加一条测试。
2. **同一个链接用两次**（两个标签页都打开了，一个先提交）：第二次提交 410 `token_invalid`，页面显示「链接失效」，不报未知错误。→ Task 2 后端测试、Task 6 前端测试。
3. **批准后、设密码前被停用**：链接 check 和 set 都 410，不会把停用的人登录进去。→ Task 2 测试。
4. **改了还没设密码的人的邮箱**：旧邮箱里的链接立刻失效，新邮箱收到新链接。→ Task 5 测试。
5. **同一台电脑上已登录 A，又打开 B 的设密码链接**：设好后是 B 登录着，页面上不残留 A 的缓存（团队列表、管理后台）。→ Task 6 前端测试。

---

### Task 1: 数据库脚本和会话检查

**Files:**
- Create: `backend/src/main/resources/db/migration/V9__single_company.sql`
- Modify: `backend/src/main/java/app/chat/identity/internal/UserRepository.java:49-57`（`isActive`）
- Test: `backend/src/test/java/app/chat/identity/MigrationTests.java`、`backend/src/test/java/app/chat/identity/InactiveSessionTests.java`

**Interfaces:**
- Produces: `user_tokens.purpose` 允许 `'set_password'`；`UserRepository.isActive(UUID)` 要求 `password_hash IS NOT NULL`。

- [ ] **Step 1: 先确认 Docker 在跑**（后端测试要用）

Run: `docker info --format '{{.ServerVersion}}'` · Expected: 打印出版本号。不通就请用户开 Docker Desktop。

- [ ] **Step 2: 写失败的测试**

`MigrationTests` 加：
- `setPasswordTokensAreAllowed`：直接插一行 `purpose = 'set_password'` 的 `user_tokens`，不抛异常；插 `'bogus'` 抛 `DataIntegrityViolationException`。

`InactiveSessionTests` 加：
- `clearingThePasswordEndsTheSession`：`signedUp(email, 'Ann')` 登录后，`UPDATE users SET password_hash = NULL WHERE id = …`，下一个 `GET /api/me` 是 401。

V9 里清临时密码的那句 UPDATE 在测试库上只跑一次，没法用普通集成测试重放：用一个测试 `tempPasswordCleanupStatement` 读出 `V9__single_company.sql` 的文本，
在测试库里先建一个 `must_change_password = true` 的账号，执行文件里的那句 UPDATE，断言 `password_hash IS NULL AND NOT must_change_password AND temp_password_expires_at IS NULL`。

- [ ] **Step 3: 跑测试确认失败**

Run: `cd backend; ./gradlew test --tests 'app.chat.identity.MigrationTests' --tests 'app.chat.identity.InactiveSessionTests'`
Expected: 新加的三个用例 FAIL。

- [ ] **Step 4: 写 `V9__single_company.sql`**

```sql
-- 只有一家公司、邮箱登录、设密码链接（ADR-0018）。结构只动一处：登录链接多一种用途。
ALTER TABLE user_tokens DROP CONSTRAINT user_tokens_purpose_check;
ALTER TABLE user_tokens ADD CONSTRAINT user_tokens_purpose_check
    CHECK (purpose IN ('verify_email', 'reset_password', 'set_password'));

-- 没有临时密码了：还没改掉临时密码的人，临时密码作废，等他点忘记密码或管理员重发链接
UPDATE users SET password_hash = NULL, must_change_password = false, temp_password_expires_at = NULL
 WHERE must_change_password;
```

先在开发库上确认约束名：`docker compose -f deploy/compose.dev.yml exec postgres psql -U chat -c "\d user_tokens"`，名字不同就照实际的写。

- [ ] **Step 5: `isActive` 的 SQL 加上 `AND u.password_hash IS NOT NULL`**，注释写清：清掉密码的人（上线脚本）下一个请求就退出。`activeAmong` 不动（推送用，没密码的人本来就没有登录会话）。

- [ ] **Step 6: 跑测试确认通过**

Run: 同 Step 3 · Expected: PASS。

---

### Task 2: 设密码链接代替临时密码（后端）

**Files:**
- Modify: `identity/internal/UserTokenRepository.java`、`AuthEmails.java`、`AccountService.java`、`AuthController.java`、`LoginThrottle.java`、`MeController.java`、`Sessions.java`、`AccessRevoker.java`、`AdminService.java`、`AdminController.java`、`AdminDtos.java`、`Dtos.java`、`PlatformBootstrap.java`（只改发信那段，Task 4 再整体改）
- Delete: `identity/internal/TempPasswords.java`、`identity/internal/PasswordChangeGate.java`
- Test: Create `backend/src/test/java/app/chat/identity/PasswordLinkTests.java`；Modify `AccountFlowTests.java`、`AdminApplicationsTests.java`、`AdminEmployeesTests.java`、`internal/AccessRevokerTests.java`、`support/TestAccounts.java`；Delete `PasswordChangeGateTests.java`
- Docs: `docs/api/openapi.yaml`

（路径省略的前缀：`backend/src/main/java/app/chat/`。）

**Interfaces:**
- Produces:
  - `UserTokenRepository.Purpose { verify_email, reset_password, set_password }`
  - `Optional<UUID> UserTokenRepository.peek(String token, Purpose purpose)`：和 `consume` 同样的条件，但不写 `used_at`
  - `boolean UserTokenRepository.hasLive(UUID userId, Purpose purpose)`：有没有没用过、没过期的
  - `AccountService.SETUP_TTL = Duration.ofHours(72)`
  - `String AccountService.setupLinkName(String token)`：链接有效且账号 active → 真名；否则 410 `token_invalid`
  - `UserRow AccountService.setPasswordWithLink(String token, String newPassword)`
  - `MailMessage AuthEmails.setPassword(String to, String name, String locale, String token)`，链接 `PUBLIC_URL/set-password?token=…`
  - `void Sessions.signIn(HttpServletRequest, HttpServletResponse, UUID userId)`（去掉 mustChangePassword 参数）
  - 接口：`POST /api/auth/password/set/check {token}` → `200 {displayName}` | `410 token_invalid`；
    `POST /api/auth/password/set {token, password}` → `200 Me`（已登录）| `410 token_invalid`
  - `Me` 去掉 `mustChangePassword`
  - `POST /api/admin/employees/{id}/send-password-link` → `{mailSent}`（代替 `resend-password`）
  - `AdminDtos.Employee` 的 `mustChangePassword` 换成 `boolean passwordSet`

- [ ] **Step 1: 写失败的测试 `PasswordLinkTests`**

用 `RecordingMailer` 从邮件正文里取 `set-password?token=(\S+)`。用例和断言：
- `approvalMailsASetPasswordLink`：管理员批准申请 → 收件人收到一封邮件，正文有 `/set-password?token=`，不含「临时密码」「Temporary password」；账号 `password_hash` 为空。
- `checkDoesNotConsume`：同一个 token 调两次 `/set/check` 都是 200，`displayName` 是真名；之后 `/set` 照样成功。
- `setSignsInAndEndsOtherSessions`：先给账号设好密码并在 client A 登录，再发一个 set_password 链接（管理员「发链接」对没密码的人才发 set，这里直接用 `UserTokenRepository.issue`），用 client B 提交 → B 的 `GET /api/me` 200，A 的 401。
- `linkWorksOnce`：`/set` 两次，第二次 410 `token_invalid`。
- `expiredLinkIs410`：把 `expires_at` 改到过去 → check 和 set 都 410。
- `disabledAccountLinkIs410`：批准后停用 → check 和 set 都 410，没有会话。（Review Focus 3）
- `newLinkVoidsOld`：管理员对同一个人「发链接」两次，第一封的 token 410，第二封能用。
- `shortPasswordIs400`：9 位密码 → 400 `validation_failed`，token 没被用掉（之后 10 位能成功）。
- `forgotPasswordForAccountWithoutPassword`：批准后不设密码，`/forgot` 填他的邮箱 → 收到 set_password 链接（72 小时，`user_tokens.purpose = 'set_password'`）。
- `forgotPasswordForAccountWithPassword`：有密码的人 → 收到 `/reset-password?token=` 链接，purpose `reset_password`。
- `tokenNotLogged(CapturedOutput)`：批准并提交后，日志里找不到 token 和邮箱。
- `linkAttemptsAreRateLimitedPerIp`：同一个 IP 用乱写的 token 调 `/set/check` 30 次都是 410，第 31 次 429 `too_many_attempts`。

`AdminEmployeesTests`：删掉 `resendInvalidatesOldTempPassword`、`resendKillsExistingSessionsAndSockets`、`credentialsMailShowsLocalTimeWithOffset`、`resendNeedsAUsername`；
`resendStillWorksWhenMailFails`、`resendRefusesSelfAndDisabled` 改成新接口 `send-password-link`，并改成：对自己可以发（200）；停用的 409 `employee_disabled`。新加
`sendLinkToSomeoneWithPasswordKeepsTheirPassword`：有密码的员工收到 `/reset-password` 链接，他原来的密码照样能登录、原来的会话还在。

`AdminApplicationsTests`：`approveSendsCredentials` 改成断言邮件里是设密码链接；`tempPasswordNotLogged` 改成断言 token 不进日志；`approveRevokesOutstandingResetLinks` 保留。

删掉 `PasswordChangeGateTests.java`；`TestAccounts.requirePasswordChange` 删掉。`AccountFlowTests` 里断言 token 以哈希存储的用例，把 set_password 也加进去。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd backend; ./gradlew test --tests 'app.chat.identity.*'` · Expected: 新用例 FAIL（编译错误也算）。

- [ ] **Step 3: 实现**

- `UserTokenRepository`：加 `set_password`、`peek`、`hasLive`。
- `AuthEmails.setPassword`：中文——主题「设置密码，开始用 Chat」；问候「{真名}，你好：」；正文「你的账号已经开通。点下面的按钮设置密码，设好就直接登录。\n链接 72 小时内有效，只能用一次。\n以后登录填这个邮箱：{邮箱}」；按钮「设置密码」；页脚「链接过期了？在登录页点『忘记密码』再发一封。不认识这封邮件就忽略。」英文对应写。
- `AccountService`：加 `SETUP_TTL`、`setupLinkName`、`setPasswordWithLink`（`consume` → 账号必须 active，不然 410 → `users.setOwnPassword`，它已经清 `must_change_password`）。
  `forgotPassword`：去掉 409 `temp_password_unchanged`；有密码发重设链接（1 小时），没密码发 `set_password` 链接（72 小时）。删 `setInitialPassword` 和 `checkLogin` 里临时密码过期那段。
- `AuthController`：两个新接口。`/set` 成功后 `sessions.signOutEverywhere(user.id(), null)`，再 `sessions.signIn(request, response, user.id())`，`throttle.loginSucceeded(…)`，返回 `accounts.me(user.id())`。
  两个接口都先调新加的 `LoginThrottle.checkLinkAttempt(String ip)`：每个 IP 每小时 30 次，超了 429 `too_many_attempts`，防止拿 token 乱猜。
- `MeController`：删 `/api/me/password/initial`。`Sessions`：删 `mustChangePassword`、`passwordChanged` 和 signIn 的参数。删 `PasswordChangeGate`、`TempPasswords`。
- `AccessRevoker`：删 `reissueTempPassword`。
- `AdminService.approve`：事务里 `users.activate(...)` 后 `tokens.issue(id, set_password, SETUP_TTL)`，提交后 `mail.sendIfAllowed(() -> authEmails.setPassword(...))`。
  `resendPassword` 改名 `sendPasswordLink(UUID actorId, UUID employeeId)`：停用的 409；没密码 → 新 set_password 链接；有密码 → `reset_password` 链接（`AccountService.RESET_TTL`），不清密码、不踢下线；去掉「不能对自己」。
  承载明文 token 的 record 照 `Credentials` 的样子写 `toString` 不带 token。
- `PlatformBootstrap`：建第一个管理员和「卡住了再发」改成发 set_password 链接；「卡住」的判断从「临时密码过期」换成 `!tokens.hasLive(id, set_password)`。
- `openapi.yaml`：加两个接口，删 `/api/me/password/initial`，`resend-password` 换成 `send-password-link`，`Me`、`Employee` 字段跟着改，删掉临时密码相关的错误码。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd backend; ./gradlew test` · Expected: 全部 PASS（`ModularityTests` 也过）。

---

### Task 3: 邮箱登录、去掉用户名、申请不填公司（后端）

**Files:**
- Modify: `identity/internal/AccountService.java`、`Dtos.java`、`AuthController.java`、`UserRepository.java`、`CompanyRepository.java`、`ApplicationService.java`、`AdminService.java`、`AdminController.java`、`AdminDtos.java`、`AccountEmails.java`、`LoginThrottle.java`（如果 key 名里写着 login 就不用改，只是传进来的是邮箱）
- Rename: `identity/internal/CompanyController.java` → `ApplicationController.java`
- Delete: `identity/internal/UsernameSuggester.java`
- Test: `support/IntegrationTest.java`、`support/TestAccounts.java`、`identity/LoginFlowTests.java`、`ApplicationFlowTests.java`、`AdminApplicationsTests.java`、`AdminEmployeesTests.java`、`AvatarTests.java`、`InactiveSessionTests.java`、`notification/RevokedPushTests.java`、`team/TeamFlowTests.java`；Delete `identity/internal/UsernameSuggesterTests.java`
- Docs: `docs/api/openapi.yaml`

**Interfaces:**
- Consumes: Task 2 的 `Sessions.signIn(request, response, userId)`。
- Produces:
  - `CompanyRow CompanyRepository.home()`：kunzz 那一行
  - `UserRow AccountService.checkLogin(String rawEmail, String password)`、`void AccountService.forgotPassword(String rawEmail)`
  - `Dtos.LoginRequest(String email, String password)`、`Dtos.ForgotPasswordRequest(String email)`
  - `Me` 去掉 `username`、`companyCode`（`mustChangePassword` 已在 Task 2 去掉，`platformAdmin` 在 Task 4 去掉）
  - `POST /api/applications {displayName, email, locale, policyVersion}` → 202；删 `GET /api/companies/{code}`、`POST /api/companies/{code}/applications`
  - `void ApplicationService.apply(String displayName, String email, String locale, String acceptedPolicy, String ip)`
  - `POST /api/admin/applications/{id}/approve`（不要请求体）→ `Approved(UUID userId, boolean mailSent)`
  - `void UserRepository.activate(UUID id)`（不再收用户名）
  - `AdminDtos.Application` 去掉 `suggestedUsername`；`Employee` 去掉 `username`
  - 测试支持：`TestAccounts.employee(String email, String displayName) -> UUID`（kunzz 里）；`IntegrationTest.signedIn(String email)`；`IntegrationTest.employee(String displayName) -> ApiClient`

- [ ] **Step 1: 改测试支持类**：`signedIn` 发 `{"email": …, "password": PASSWORD}`；`TestAccounts.employee(email, name)` 建在 kunzz、`username` 为 null；删 `legacy`（`signedUp` 改用 `employee`）。

- [ ] **Step 2: 写失败的测试**（`LoginFlowTests` 重写）
- `emailLoginIgnoresCaseAndSpaces`：建 `ann-xxx@example.test`，用 `"  ANN-xxx@Example.TEST "` 登录 200；`/api/me` 没有 `username`、`companyCode`、`platformAdmin`、`mustChangePassword` 字段，`companyName` 是 `TestAccounts.KUNZZ_NAME`。（Review Focus 1）
- `oldUsernameLoginIsGone`：账号库里有 `username = 'hms'`，用 `hms@kunzz` 登录 401 `invalid_credentials`，用邮箱登录 200。
- `pendingRejectedDisabledAndNoPasswordAllGet401`：四种账号用对的密码（没密码那种随便填）都是 401 `invalid_credentials`，而且错误次数照样计入限流（第 6 次 429 `too_many_attempts`）。
- `otherCompanyAccountsCannotSignIn`：在别的公司（`accounts.company("x"+随机)`）直接插一个有密码的账号，用邮箱登录 401。
- `forgotPasswordByEmail`：`{"email": "  ANN…  "}` 202 并收到邮件；不存在的邮箱 202、不发信。
- `ApplicationFlowTests`：`POST /api/applications` 建出 kunzz 里的 pending；邮箱大小写空格规范化；`oldRegistrationIsGone` 加上 `GET /api/companies/kunzz` 和 `POST /api/companies/kunzz/applications` 都 404；`companyInfoIsPublic` 删掉。
- `AdminApplicationsTests`：`approve` 不带请求体 200；删 `listShowsSuggestion`、`approveWithTakenUsernameIs409`、`usernameCheck`、`otherCompanysApplicationIs404`（别家公司的人已经登录不了）；`GET /api/admin/usernames/check` 404。
- `AdminEmployeesTests`：删 `listsOnlyOwnCompany`、`superadminCannotTouchAnotherCompany`、`legacyEmailLoginStopsAfterUsername`；`PUT /api/admin/employees/{id}/username` 404。
- `TeamFlowTests`：`teamBelongsToCreatorsCompany` 断言是 kunzz；删 `otherCompanyCannotPreviewOrAccept`（别家的人登录不了，邀请里的公司检查留着不动）。
- `InactiveSessionTests`：删 `disabledCompanyLosesItsSessions`（没有停用公司的入口了）。

- [ ] **Step 3: 跑测试确认失败**

Run: `cd backend; ./gradlew test --tests 'app.chat.identity.*' --tests 'app.chat.team.*'` · Expected: FAIL。

- [ ] **Step 4: 实现**
- `AccountService.findByLogin` 换成按 `users.findInCompanyByEmail(companies.home().id(), normalizeEmail(email))` 找；`loginName` 删掉，限流用规范化后的邮箱。`invalid_credentials` 的英文消息改成 `Email or password is wrong`。
- `UserRepository`：删 `findByUsername`、`findLegacyByEmail`、`usernameTaken`、`setUsername`；`activate(UUID id)`。`insertActive` 的 username 参数传 null 即可，签名不动。
- `ApplicationService` 用 `companies.home()`，删 `company(code)`；`ApplicationController` 只有 `POST /api/applications`。
- `AdminService`：删 `checkUsername`、`assignUsername`、建议用户名；`approve(actorId, applicationId)`。`AccountEmails.credentials`、`usernameAssigned` 删掉。
- `openapi.yaml` 同步。

- [ ] **Step 5: 跑测试确认通过**

Run: `cd backend; ./gradlew test` · Expected: 全部 PASS。

---

### Task 4: 去掉平台后台、合成一种管理员、启动时的管理员（后端）

**Files:**
- Delete: `identity/internal/PlatformController.java`、`PlatformService.java`、`PlatformDtos.java`
- Rename: `identity/internal/PlatformBootstrap.java` → `AdminBootstrap.java`
- Modify: `AdminAccess.java`、`AdminService.java`、`AccountService.java`（`me`）、`Dtos.java`、`UserRepository.java`、`backend/src/main/resources/application.yml`、`deploy/compose.prod.yml`、`deploy/.env.example`
- Test: Delete `identity/PlatformTests.java`；Create `identity/AdminBootstrapTests.java`；Modify `AdminEmployeesTests.java`、`LoginFlowTests.java`
- Docs: `docs/api/openapi.yaml`

**Interfaces:**
- Produces:
  - `AdminBootstrap.DEV_EMAIL = "admin@chat.test"`，`DEV_DISPLAY_NAME = "Dev Admin"`
  - `boolean AdminBootstrap.ensureDevAdmin(Path file, boolean prodProfile)`：在 kunzz 里按 `DEV_EMAIL` 建或修正：active、`superadmin`、密码等于文件里的、已同意当前隐私说明。不再碰 `dev` 公司。
  - `void AdminBootstrap.configureFirstAdmin(String email, String name)`
  - `/api/platform/**` 全部 404；`Me` 去掉 `platformAdmin`

- [ ] **Step 1: 写失败的测试**

`AdminBootstrapTests`（照原 `PlatformTests` 里启动相关用例改写，调用 `configureFirstAdmin` 前先把 kunzz 的管理员清到需要的状态；数据库共用，用例结束把改过的人恢复或用随机邮箱）：
- `devAdminSignsInWithEmail`：`ensureDevAdmin(tempFile, false)` 后用 `admin@chat.test` + 文件里的密码登录 200，`role = superadmin`，`policyAccepted = true`。
- `devAdminRefusedUnderProdProfile`：返回 false，库里没有这个邮箱的账号。
- `firstAdminCreatedWhenNoAdminExists`：kunzz 里没有 active 的 superadmin 时，`configureFirstAdmin(email, "Ivy")` 建出 active、superadmin、没密码的账号，并发 set_password 链接。
- `firstAdminRemailedWhileLinkExpired`：上一条之后把链接改成过期，再调一次 → 新链接邮件；链接还有效时不再发。
- `nothingHappensWhenAnAdminExists`：已有别的 active superadmin，`configureFirstAdmin` 给一个已存在的普通员工邮箱 → 他仍是 employee，没发信。
- `existingAccountPromotedOnlyWhenLockedOut`：所有 superadmin 都停用时，已存在的员工邮箱被设成 superadmin。
- `withoutNameNothingIsCreated`：没有管理员、邮箱不存在、name 为空 → 不建，只记警告。

`AdminEmployeesTests`：删 `platformAdminIsOffLimits`；新加 `formerPlatformAdminIsAnOrdinaryAdmin`：`platform_admin = true` 且是 superadmin 的人，别的管理员可以停用他、取消他的管理员（只要还剩一个）。
`LoginFlowTests`：`superadminAndPlatformAdminShowInMe` 改成只断言 `role`，`/api/me` 没有 `platformAdmin`；新加 `platformApiIsGone`：管理员调 `GET /api/platform/companies` 404。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd backend; ./gradlew test --tests 'app.chat.identity.*'` · Expected: FAIL。

- [ ] **Step 3: 实现**
- 删平台三件套和 `AdminAccess.requirePlatformAdmin`；`AdminService` 删 `requireNotPlatformAdmin` 和 `cannot_target_platform_admin`。
- `AdminBootstrap.configureFirstAdmin` 规则照设计文档：只有 kunzz 里没有能用的管理员时才建或提升；有管理员时只处理「启动时建的、还没设密码的那个人链接过期或上次没发出去」的补发。
  `UserRepository.hasActiveAdmin` 只看 `company_role = 'superadmin'`。
- `application.yml` 删 `chat.platform-admin-username`；`compose.prod.yml`、`.env.example` 删 `PLATFORM_ADMIN_USERNAME`，两个保留的变量注释改成「第一个管理员」。
- `openapi.yaml` 删 `/api/platform/**`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd backend; ./gradlew test` · Expected: 全部 PASS。

---

### Task 5: 管理员直接添加员工、改邮箱（后端）

**Files:**
- Modify: `identity/internal/AdminService.java`、`AdminController.java`、`AdminDtos.java`、`AccountEmails.java`、`UserRepository.java`（如需要）
- Test: Create `backend/src/test/java/app/chat/identity/AdminAddAndEmailTests.java`
- Docs: `docs/api/openapi.yaml`

**Interfaces:**
- Consumes: Task 2 的 `UserTokenRepository.issue/revoke`、`AuthEmails.setPassword`、`AccountService.SETUP_TTL`。
- Produces:
  - `POST /api/admin/employees {displayName, email, locale}` → `201 EmployeeMail` | `409 email_taken` | `409 application_pending`
  - `PUT /api/admin/employees/{id}/email {email}` → `200 EmployeeMail` | 同样两个 409 | `404 employee_not_found`
  - `AdminDtos.AddEmployeeRequest(displayName, email, locale)`（locale 为空当 `zh-CN`；真名和邮箱规则同 `ApplyRequest`）
  - `AdminDtos.ChangeEmailRequest(@NotBlank @Email @Size(max = 254) String email)`
  - `AdminDtos.EmployeeMail(Employee employee, boolean mailSent)`
  - `EmployeeMail AdminService.addEmployee(UUID actorId, String displayName, String email, String locale)`
  - `EmployeeMail AdminService.changeEmail(UUID actorId, UUID employeeId, String email)`
  - `MailMessage AccountEmails.emailChanged(UserRow before, String newEmail)`（发给旧邮箱）

- [ ] **Step 1: 写失败的测试 `AdminAddAndEmailTests`**
- `addEmployeeMailsALink`：管理员添加 `"  Bob@Example.TEST "` → 201，`employee.email` 是小写去空格的，`passwordSet = false`；收到设密码链接；用链接设好密码后第一次 `/api/me` 的 `policyAccepted = false`。（Review Focus 1）
- `addEmployeeConflicts`：邮箱已是员工 409 `email_taken`；已停用的员工也 409 `email_taken`；正在申请 409 `application_pending`；被拒过的邮箱可以添加（201）。
- `addEmployeeIsRecorded`：`admin_actions` 有一行 `add_employee`。
- `employeesCannotAdd`：普通员工调用 404。
- `changeEmailBeforePasswordMovesTheLink`：没设密码的人有一个链接，改邮箱后旧 token check 410，新邮箱收到新链接能用。（Review Focus 4）
- `changeEmailAfterPasswordNotifiesOldAddress`：有密码的人改邮箱 → 旧邮箱收到通知，正文含新邮箱；密码不变，用新邮箱能登录、旧邮箱不能；他原来的会话还在。
- `changeEmailConflicts`：撞员工 409 `email_taken`，撞申请 409 `application_pending`；改成自己现在的邮箱（大小写不同）200、`mailSent = false`、不记操作。
- `adminCanChangeOwnEmail`：200，会话还在。
- `changeEmailIsRecorded`：`admin_actions` 有一行 `change_email`。
- `mailFailureStillChanges`：让 `RecordingMailer` 失败一次（照现有 `mailFailureIsReported` 的写法）→ 200、`mailSent = false`、邮箱已经改了。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd backend; ./gradlew test --tests 'app.chat.identity.AdminAddAndEmailTests'` · Expected: FAIL。

- [ ] **Step 3: 实现**
- 两个操作都在事务里先查冲突（`findInCompanyByEmail`，status 为 pending → `application_pending`，否则 `email_taken`），`DuplicateKeyException` 当 `email_taken`；改邮箱先 `lockEmployee`。
- 添加：`users.insertActive(home, email, name, locale, null, null, false, null, null)`，发 set_password 链接，记 `add_employee`。
- 改邮箱：`users.setEmail`；没密码 → 重发 set_password 链接到新邮箱（`issue` 会作废旧的）；有密码 → `tokens.revoke(id, reset_password)`，提交后给旧邮箱发 `emailChanged(before, newEmail)`；记 `change_email`。
- `emailChanged` 文案：「管理员把你的 Chat 登录邮箱改成了 {新邮箱}，以后用新邮箱登录，密码不变。\n不是你要改的，请联系管理员。」英文对应写。
- `openapi.yaml` 加两个接口和 `application_pending`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd backend; ./gradlew test` · Expected: 全部 PASS。

---

### Task 6: 前端登录、申请、设密码页，去掉平台后台

**Files:**
- Modify: `frontend/src/api/types.ts`、`api/account.ts`、`router.tsx`、`app/guards.tsx`、`app/AppShell.tsx`、`auth/LoginPage.tsx`、`auth/ForgotPasswordPage.tsx`、`auth/ApplyPage.tsx`、`profile/ProfilePage.tsx`、`lib/errors.ts`、`i18n/zh.ts`、`i18n/en.ts`、`ui/icons.tsx`（`PlatformIcon` 没人用了就删）
- Rewrite: `auth/SetPasswordPage.tsx`（变成公开的设密码链接页）
- Delete: `auth/FindCompanyPage.tsx`、`src/platform/`（整个目录）、`api/platform.ts`
- Test: `frontend/src/auth/auth.test.tsx`

**Interfaces:**
- Consumes: Task 2、3 的接口。
- Produces（`api/account.ts`）：
  - `useLogin()` 的输入 `{ email: string; password: string }`
  - `forgotPassword(email: string): Promise<void>`
  - `checkSetupLink(token: string): Promise<{ displayName: string }>`
  - `useSetPasswordWithLink()`：mutation，输入 `{ token: string; password: string }`，返回 `Me`
  - 登录和设密码成功共用一个函数 `rememberSignedIn(client: QueryClient, me: Me)`：换了人就丢掉其他缓存（把 `useLogin` 现在 onSuccess 里那段搬进来）
  - `Me` 类型：`id, email, displayName, companyName, role, locale, theme, policyAccepted, avatarUrl`

- [ ] **Step 1: 写失败的测试**（`auth.test.tsx`，照现有用例的 mock 方式）
- `login sends email`：填「邮箱」和「密码」提交，请求体是 `{ email, password }`；页面上没有「用户名」字样。
- `forgot password sends email`。
- `set-password link: shows greeting then signs in`：check 返回 `{ displayName: '林小明' }` → 页面出现「林小明」；填两次 10 位密码提交 → 请求 `/api/auth/password/set`，跳到 `/`。
- `set-password link: invalid link`：check 410 → 显示链接失效的说明和去「忘记密码」的链接；没有密码框。
- `set-password link: used in another tab`：check 200，提交 410 → 换成链接失效的说明。（Review Focus 2）
- `set-password link: replaces the previous user`：缓存里先放 A 的 `me` 和一份 `['teams']` 数据，B 设好密码后 `['teams']` 缓存被清掉、`me` 是 B。（Review Focus 5）
- `apply without company`：`/join` 只有真名、邮箱、隐私勾选；提交到 `/api/applications`；`/join/kunzz` 跳到 `/join`。
- 删掉所有临时密码、`mustChangePassword`、公司 ID、`/platform` 相关的用例。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend; npx vitest run src/auth` · Expected: FAIL。

- [ ] **Step 3: 实现**
- 路由：`/set-password` 不包 `RequireAuth` 也不包 `GuestOnly`；`/join` → `ApplyPage`；`/join/:code` → `<Navigate to="/join" replace />`；删 `/platform`。
- `RequireAuth` 删 `mustChangePassword` 那段；删 `RequirePlatformAdmin`；`AppShell` 删平台入口。
- 登录页：字段「邮箱」，`type="email"`、`autoComplete="username"`、`inputMode="email"`；成功直接去 `next`。
- 设密码页：`useQuery(['setup-link', token], () => checkSetupLink(token), { retry: false })`；没有 token 或 410 → 失效说明 + 「重新发一封」链接到 `/forgot-password`；有效 → 标题「设置密码」、副标题「{真名}，你好。设好密码就直接登录，以后用邮箱和这个密码登录。」两个密码框，规则照 `ResetPasswordPage`；成功 `navigate('/', { replace: true })`（同意隐私的事交给 `RequireAuth`）。
- 个人资料删「用户名」那行，公司名留着只读。
- `errors.ts`：删 `temp_password_expired`、`temp_password_unchanged`、`password_change_required`、`password_already_set`、`company_not_found`、`same_as_temporary`、`username_*`、`cannot_target_platform_admin`、`superadmin_active`、`company_has_platform_admin`、`company_code_taken`、`cannot_disable_own_company`、`superadmin_not_found`、`company_disabled`；加 `application_pending`。`invalid_credentials` 的文案改成「邮箱或密码不对」。
- `zh.ts`、`en.ts`：删用不到的键，加新文案。所有「超级管理员」改成「管理员」。

- [ ] **Step 4: 跑检查确认通过**

Run: `cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` · Expected: 全部通过（`e2e` 里的类型错误留给 Task 8，oxlint 只看语法规则）。

---

### Task 7: 前端管理后台：批准、添加员工、改邮箱、发链接

**Files:**
- Modify: `frontend/src/api/admin.ts`、`admin/ApplicationsTab.tsx`、`admin/EmployeesTab.tsx`、`admin/AdminPage.tsx`、`i18n/zh.ts`、`i18n/en.ts`
- Create: `frontend/src/admin/AddEmployeeDialog.tsx`、`frontend/src/admin/ChangeEmailDialog.tsx`（都用 `ui/Dialog.tsx`）
- Test: `frontend/src/admin/admin.test.tsx`

**Interfaces:**
- Consumes: Task 3、5 的接口。
- Produces（`api/admin.ts`）：
  - `Application`：`id, displayName, email, locale, appliedAt`
  - `Employee`：`id, displayName, email, status, superadmin, passwordSet, lastSignInAt, createdAt, avatarUrl`
  - `approve(id: string): Promise<{ userId: string; mailSent: boolean }>`
  - `addEmployee(body: { displayName: string; email: string; locale: 'zh-CN' | 'en' }): Promise<EmployeeMail>`
  - `changeEmployeeEmail(id: string, email: string): Promise<EmployeeMail>`
  - `sendPasswordLink(id: string): Promise<MailResult>`
  - `interface EmployeeMail { employee: Employee; mailSent: boolean }`
  - 删 `checkUsername`、`assignUsername`、`resendPassword`、`UsernameCheck`

- [ ] **Step 1: 写失败的测试**（`admin.test.tsx`）
- `approve has no username box`：申请行里没有用户名输入框，点「批准」请求体为空；`mailSent: false` 时出现「邮件没发出去」提示和「重发」。
- `add employee`：点「添加员工」→ 对话框填真名、邮箱、语言 → 请求 `POST /api/admin/employees`；409 `application_pending` 显示「这个邮箱正在申请，去『申请』里批准」；409 `email_taken` 显示在邮箱框下面。
- `change email`：员工行「改邮箱」→ 对话框 → `PUT …/email`；成功后列表重新拉。
- `send link`：没设密码的人显示「还没设密码」，按钮「重发设置密码链接」；有密码的人按钮「发重设密码链接」；都调 `send-password-link`。
- `no usernames or platform`：员工列表显示邮箱，没有「用户名」「补用户名」；页面里没有「超级管理员」字样，只有「管理员」。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend; npx vitest run src/admin` · Expected: FAIL。

- [ ] **Step 3: 实现**：两个对话框照现有对话框的写法（`showModal`、错误显示在字段下面、提交中按钮转圈）；列表操作都用 `useAdminAction`。添加员工的语言默认中文。

- [ ] **Step 4: 跑检查确认通过**

Run: `cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` · Expected: 全部通过。

---

### Task 8: e2e 和开发脚本

**Files:**
- Modify: `frontend/e2e/helpers.ts`、`e2e/signup.spec.ts`、`e2e/chat.spec.ts`、`e2e/files.spec.ts`、`e2e/avatar.spec.ts`、`e2e/long-names.spec.ts`、`deploy/dev/seed-accounts.mjs`（只改，不跑）

**Interfaces:**
- Produces（`helpers.ts`）：
  - `DEV_ADMIN = 'admin@chat.test'`
  - `setupLinkFromMail(request: APIRequestContext, email: string): Promise<string>`：从 Mailpit 取最新一封里 `/set-password?token=(\S+)` 的 token，最多等 10 秒
  - `setOwnPassword(request, email): Promise<void>`：用链接调 `/api/auth/password/set` 设成 `PASSWORD`，没同意隐私就同意
  - `newEmployee(request, displayName): Promise<{ email: string; password: string }>`：`POST /api/applications` → `admin@chat.test` 批准 → `setOwnPassword`
  - `signInThroughUi(page, email, password)`：填「邮箱」
  - `apiDevice().login(email, password)`

- [ ] **Step 1: 改 helpers 和用到 `username` 的四个 spec**（`userA.username` → `userA.email`），删掉批准时的用户名重试循环。

- [ ] **Step 2: 重写 `signup.spec.ts`**
- `apply, get approved, set your password from the email link`：新人在登录页点「申请账号」填真名、邮箱 → 管理员在 `/admin` 批准（界面操作）→ 新人打开邮件里的链接（`page.goto('/set-password?token=…')`）→ 设密码 → 直接进到欢迎页；退出后用邮箱和新密码能登录。
- `admin adds an employee directly`：管理员「添加员工」→ 新人打开链接设密码 → 先到隐私同意页、同意后到欢迎页。
- 删 `someone from another company can't open a dev team's invite link`。

- [ ] **Step 3: 改 `seed-accounts.mjs`**：管理员换成 `admin@chat.test`，账号建在 kunzz，批准不带用户名，从 Mailpit 取链接设密码；顶部注释同步。**不跑这个脚本。**

- [ ] **Step 4: 跑 e2e**

先确认 Docker 服务和后端在跑（后端代码改过要先停 8080 上的旧进程再 `./gradlew bootRun`，`PUBLIC_URL=http://192.168.50.17:5173`）。
Run: `cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e` · Expected: 全部通过。
申请返回 429 就清 Redis 的 `chat:limit:mail:*`（每次 e2e 约申请 6 次，一小时最多跑 5 次左右）。

---

### Task 9: 文档

**Files:**
- Create: `docs/adr/0018-single-company-email-login.md`
- Modify: `docs/adr/0017-companies-and-approval.md`（状态改成「部分被 ADR-0018 取代」并列出被换掉的几条）、`docs/adr/README.md`（索引）、`docs/runbook.md`、`docs/architecture.md`（identity 那行）、`README.md`、`CLAUDE.md`、`CHANGELOG.md`、`docs/events.md`（有用户名或公司字段才改）

- [ ] **Step 1: 写 ADR-0018**：决定（只有 kunzz、邮箱登录、设密码链接、A 加 B、管理员合成一种、改邮箱）、原因、代价和放弃的方案（照设计文档的「做法」三条）、留着不用的字段清单（`companies`、`company_id`、`username`、`platform_admin`、`must_change_password`、`temp_password_expires_at`）和以后清理的办法。
- [ ] **Step 2: 改 runbook**：第一个管理员（`PLATFORM_ADMIN_EMAIL`、`PLATFORM_ADMIN_NAME` 的新意思，只在没有管理员时生效）、所有管理员被锁在外面时的恢复办法、删掉平台后台和用户名相关的步骤。
- [ ] **Step 3: 改 README、CLAUDE.md**：`用户名@公司ID`、`/join/{公司ID}`、临时密码、平台后台、`admin@dev` 都换成新说法（`admin@chat.test`，密码还在 `backend/data/dev-admin.properties`，不写出来）。
- [ ] **Step 4: CHANGELOG「未发布」**：新增（设密码链接、直接添加员工、改邮箱）、变更（邮箱登录、申请不填公司 ID、管理员只有一种、忘记密码对没设过密码的人也能用）、移除（公司 ID、用户名、平台后台、临时密码），
  再写一条「升级时，已经批准但还没改临时密码的人，临时密码作废，在登录页点『忘记密码』或请管理员重发链接」。把「未发布」里 ADR-0017 那几条已经不成立的描述改掉，不要留下互相矛盾的话。
- [ ] **Step 5: 检查有没有漏掉的旧说法**

Run: `git grep -n -e "用户名@公司" -e "admin@dev" -e "临时密码" -e "/platform" -e "PLATFORM_ADMIN_USERNAME" -- . ':!docs/superpowers' ':!docs/adr/0017*' ':!CHANGELOG.md'`
Expected: 没有结果，或者剩下的每一处都是有意保留的（比如 V8 脚本、迁移测试）。

---

### Task 10: 全部检查，和上线前的确认

- [ ] **Step 1: 跑全部检查**

```powershell
cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run
cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e
cd backend; ./gradlew test
```
Expected: 全部通过。

- [ ] **Step 2: 在开发环境手动走一遍**（`http://192.168.50.17:5173`）：申请 → 管理员批准 → Mailpit 里点链接 → 设密码进来；管理员添加员工；改一个人的邮箱；旧的 `/join/kunzz` 链接跳到 `/join`。

- [ ] **Step 3: 上线前查正式库（先问用户同意再连服务器）**

在服务器上只读查一下，确认只有 kunzz 有账号：
```sql
SELECT c.code, count(u.*) FROM companies c LEFT JOIN users u ON u.company_id = c.id GROUP BY c.code;
SELECT count(*) FROM users WHERE must_change_password;
```
有别家公司的账号就停下来问用户（那些人上线后登录不了）。第二个数字告诉用户：上线后这些人要重新拿设密码链接。

- [ ] **Step 4: 交给用户决定提交**：列出改动的文件和检查结果，用户说提交时按项目习惯写一个提交（Backend / Frontend / Docs 分段，结尾 `Co-Authored-By`）。
