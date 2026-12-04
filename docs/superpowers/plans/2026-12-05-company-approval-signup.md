# 公司、注册审批和管理后台：实施计划（计划 A / 3）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 自助注册换成「申请 → 公司超级管理员审批 → 邮件发用户名和临时密码 → 第一次登录改密码」，一台服务器给几家公司用，各家完全隔开。

**Architecture:** 同一个数据库，`companies` 表加上 `users.company_id`、`teams.company_id`（规格「做法一」）。公司、申请、管理后台、平台后台都放在 identity 模块（`identity/internal/`），
team 模块通过 `UserSummary.companyId` 拿到公司，挡住跨公司的邀请。「必须改密码」用一个普通 servlet 过滤器挡在 Spring Security 后面，状态记在会话里。

**Tech Stack:** Spring Boot 4 / Java 25 / Spring Modulith / JdbcClient / Flyway / Spring Session Redis；React 19 + react-router 7 + TanStack Query + vitest；Playwright e2e（系统 Edge）。

**Spec:** `docs/superpowers/specs/2026-12-05-company-approval-signup-design.md`

本计划是三份里的第一份，后两份依赖它：
- 计划 B：头像照片 `docs/superpowers/plans/2026-12-05-avatar-photos.md`
- 计划 C：长名字的布局 `docs/superpowers/plans/2026-12-05-long-names.md`

## Global Constraints

- 不提交：用户只在自己要求时提交（CLAUDE.md）。每个任务结束跑检查，不跑 `git commit`。不碰 `.vscode/settings.json`、`desktop/release-update/`。
- 数据库只加新脚本 `V8__companies_and_approval.sql`，不改 V1–V7（ADR-0012）；数据访问用 JdbcClient（ADR-0014）。
- 不是成员一律 404，是成员但权限不够 403（ADR-0010）。不是超级管理员访问 `/api/admin/**`、不是平台管理员访问 `/api/platform/**`：404 `not_found`。
- 不把消息内容、临时密码写进日志（ADR-0011）。临时密码只出现在邮件里，数据库只存哈希（就存进 `password_hash`），接口从不返回。
- 改接口在同一个任务里改 `docs/api/openapi.yaml`；改推送事件改 `docs/events.md`；用户看得到的变化在 CHANGELOG「未发布」记一条。
- 前端：不写分号、单引号、一行 120–130 字左右，不跑 prettier。界面文字中英都加（`i18n/zh.ts`、`en.ts`）。注释用中文大白话。
- 公司 ID：`^[a-z0-9][a-z0-9-]{1,19}$`，全局唯一，建好不能改。用户名（`@` 前面）：`^[a-z0-9]{2,20}$`，同公司唯一。显示和登录写 `用户名@公司ID`。
- 真名（`display_name`）最长 80 字。临时密码 12 位，字符集 `ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789`，`SecureRandom`，72 小时过期。
- 账号停用、公司停用、等审核、被拒的人登录：一律 401 `invalid_credentials`，失败次数照样计入限流。
- 测试不用种子账号（陈晨、王芳）发消息、改设置；e2e 在 `dev` 公司里注册自己的新人。
- 检查命令（每个任务按涉及的一边跑）：
  - 后端：`cd backend; ./gradlew test`
  - 前端：`cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run`
  - e2e：`cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e`（Docker 和后端在跑；改了后端要重启 bootRun）

## 规格没定、这里定下的事（实现时照这个做）

1. **开发和 e2e 的平台管理员**：`chat.dev-admin.enabled`（默认 `true`，`prod` 配置里 `false`，而且 `prod` 配置激活时代码也拒绝）。开着时启动建（或修正）公司 `dev`（名字 `Dev`）和账号 `admin@dev`
   （真名 `Dev Admin`，邮箱 `admin@dev.example.test`，平台管理员 + `dev` 的超级管理员）。密码第一次随机生成，写进 `backend/data/dev-admin.properties`（`password=...`，和 `vapid.properties` 同一个目录，已被 .gitignore），
   以后启动读这个文件并保证账号的密码就是它。e2e 和种子脚本读这个文件登录。仓库里不出现这个密码。
2. **`chat.platform-admin-email`**（环境变量 `PLATFORM_ADMIN_EMAIL`，默认空）：启动时找 kunzz 里这个邮箱、状态 active 的账号，设 `platform_admin` 和 `company_role='superadmin'`。重复启动不出错。
3. **老账号**：V8 里 `email_verified_at` 为空的老账号变成 `pending`（出现在 kunzz 的申请列表里，可以批准或拒绝），其余 `active`。
4. **唯一约束**：去掉 `users_email_key`；`UNIQUE (company_id, email) WHERE status <> 'rejected'`；`UNIQUE (company_id, username) WHERE username IS NOT NULL`。被拒的人重新申请是新的一行。
5. **临时密码**能用到改密码为止或 72 小时过期；期间每次用它登录都只能去改密码。
6. **改密码页**用新接口 `POST /api/me/password/initial {newPassword}`（只在 `mustChangePassword` 时能用，不然 409 `password_already_set`）。旧的 `POST /api/me/password` 不变。
7. **邀请**：`GET /api/invites/{token}` 不再允许匿名（401）；别家公司的人预览或接受 → 404 `invite_not_found`；失效的链接照旧 410 `invite_invalid`。
8. **限流**：申请记在现有的 `mail:ip:` 桶里（每 IP 每小时 30 次）；管理员触发的邮件（批准、重发、指定超级管理员、补用户名通知）只按收件人限流（`mail:email:`，5 封/小时），不按管理员 IP。
9. **邮件发送失败**：`Mailer` 加 `boolean deliver(MailMessage)`（失败返回 false，照旧只记异常类名）。管理员的操作照样生效，响应带 `"mailSent": false`，界面提示「邮件没发出去，稍后点重发」。
10. **停用 / 重发临时密码 / 公司停用**：退出这个人所有会话（`Sessions.signOutEverywhere`），并发布 `UserEvents.AccessRevoked(userId)`；realtime 收到后关掉这个人的 WebSocket 连接。
11. **登录标识**：先 `trim().toLowerCase(Locale.ROOT)`。`@` 后面没有 `.`、而且是一家存在的公司 → 按用户名登录；否则按邮箱，只找 `username IS NULL AND status='active'` 的账号。限流键用这个规范化后的标识（`login:id:<sha>`）。
12. **忘记密码**：账号 `must_change_password` 为真 → 409 `temp_password_unchanged`；其余情况照旧总是 202。
13. 规格提到的「正在输入」和「个人卡片」现在不存在，计划 C 里不做。

## Review Focus

1. **大小写和空格**：`Hong@X.com ` 申请两次只建一条；`HMS@Kunzz` 登录等于 `hms@kunzz`。（Task 2、Task 3 的测试）
2. **跨公司拿 id 调接口**：A 公司超级管理员对 B 公司员工的 id 调任何 `/api/admin/employees/{id}/…` → 404，B 的数据不变。（Task 6 测试 `superadminCannotTouchAnotherCompany`）
3. **停用时开着的标签页**：被停用的人 WebSocket 马上断开，不再收到推送；HTTP 401。（Task 6 测试 `disablingKicksOpenSockets`）
4. **连点两次批准 / 用户名刚被占**：第二次批准 404 `application_not_found`，只发一封邮件；用户名被占 409 `username_taken`，不是 500。（Task 5 测试 `approvingTwiceSendsOneMail`、`approveWithTakenUsernameIs409`）
5. **补了用户名的老账号还用邮箱登录**：401 `invalid_credentials`；用户名登录可以。（Task 6 测试 `legacyEmailLoginStopsAfterUsername`）

---

### Task 1: 数据库 V8、账号仓库和测试账号

**Files:**
- Create: `backend/src/main/resources/db/migration/V8__companies_and_approval.sql`
- Create: `backend/src/main/java/app/chat/identity/internal/AccountStatus.java`
- Create: `backend/src/main/java/app/chat/identity/internal/CompanyRepository.java`
- Modify: `backend/src/main/java/app/chat/identity/internal/UserRow.java`, `UserRepository.java`, `JdbcUserDirectory.java`
- Modify: `backend/src/main/java/app/chat/identity/UserSummary.java`
- Modify: `backend/src/test/java/app/chat/support/IntegrationTest.java`
- Create: `backend/src/test/java/app/chat/support/TestAccounts.java`
- Test: `backend/src/test/java/app/chat/identity/MigrationTests.java`

**Interfaces:**
- Produces:
  - V8 表结构（下面 Step 3）。
  - `enum AccountStatus { pending, active, rejected, disabled }`
  - `record CompanyRow(UUID id, String code, String name, Instant createdAt, Instant disabledAt)`；`CompanyRepository`：
    `Optional<CompanyRow> findByCode(String code)`、`Optional<CompanyRow> findById(UUID id)`、`List<CompanyRow> findAll()`、`UUID insert(String code, String name)`、
    `void setDisabled(UUID id, boolean disabled)`、`static final String KUNZZ = "kunzz"`。
  - `UserRow(UUID id, UUID companyId, String email, Instant emailVerifiedAt, String passwordHash, String displayName, String locale, String theme, String username,
    AccountStatus status, String companyRole, boolean platformAdmin, boolean mustChangePassword, Instant tempPasswordExpiresAt, Instant lastSignInAt, Instant createdAt)`，
    加 `boolean superadmin()`（`"superadmin".equals(companyRole)`）。
  - `UserRepository` 新增：`Optional<UserRow> findByUsername(UUID companyId, String username)`、`Optional<UserRow> findLegacyByEmail(String email)`（`username IS NULL AND status='active'`）、
    `Optional<UserRow> findInCompanyByEmail(UUID companyId, String email)`（不含 rejected）、`List<UserRow> findByCompany(UUID companyId, Collection<AccountStatus> statuses)`、
    `UUID insertApplicant(UUID companyId, String email, String displayName, String locale)`、
    `UUID insertActive(UUID companyId, String email, String displayName, String locale, String username, String passwordHash, boolean mustChange, Instant tempExpires, String companyRole)`、
    `void activate(UUID id, String username, String passwordHash, Instant tempExpires)`、`void setStatus(UUID id, AccountStatus s)`、`void setTempPassword(UUID id, String hash, Instant expires)`、
    `void setInitialPassword(UUID id, String hash)`（清 must_change 和过期时间）、`void setUsername(UUID id, String username)`、`void setCompanyRole(UUID id, String role)`、
    `void setPlatformAdmin(UUID id, boolean on)`、`void updateApplicant(UUID id, String displayName, String email)`、`void rename(UUID id, String displayName)`、`void touchSignIn(UUID id)`、`boolean usernameTaken(UUID companyId, String username)`、
    `int countSuperadmins(UUID companyId)`（active 的）。旧的 `insert`、`markVerified` 留到 Task 2 删。
  - `UserSummary(UUID id, String displayName, String email, String locale, UUID companyId)`。
  - 测试：`TestAccounts`（Spring `@Component`，放在 test 源码里，被 `IntegrationTest` 自动装配为 `accounts`）：
    `UUID company(String code)`（没有就建，返回 id）、`UUID employee(String companyCode, String username, String email, String displayName)`（active、密码 `PASSWORD`、已同意当前隐私版本）、
    `void makeSuperadmin(UUID userId)`、`void makePlatformAdmin(UUID userId)`。
  - `IntegrationTest.signedUp(String email, String displayName)` 签名不变：在 kunzz 里建一个**没有用户名**的 active 账号（等于老账号），用邮箱登录，返回已登录的 `ApiClient`。
    新增 `ApiClient signedIn(String login)`（用 `PASSWORD` 登录）、`ApiClient employee(String companyCode, String displayName)`（随机用户名 `u` + 8 位十六进制，返回已登录的客户端）。

- [ ] **Step 1: 写迁移测试** `MigrationTests`（继承 `IntegrationTest`，用 `jdbc`）：
  - `kunzzExists`：`SELECT name FROM companies WHERE code='kunzz'` = `Kunzz`。
  - `sameEmailInTwoCompanies`：两家公司各插一个 `a@x.test` 都成功；同公司再插一个 active 的抛 `DuplicateKeyException`；同公司插一个 `rejected` 的成功。
  - `usernameUniquePerCompany`：同公司两个 `hms` 抛异常；不同公司都成功。
  - `codeFormat`：插 `Kunzz`、`k`、`-ab` 抛异常（CHECK）。
  - `displayNameAllows80`：80 个字的真名能存。
- [ ] **Step 2: 跑测试，确认失败**：`cd backend; ./gradlew test --tests '*MigrationTests'` → 表 `companies` 不存在。
- [ ] **Step 3: 写 V8**：
  - `companies(id uuid PK DEFAULT gen_random_uuid(), code varchar(20) NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,19}$'), name varchar(80) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), disabled_at timestamptz)`；插入 `('kunzz','Kunzz')`。
  - `users`：加 `company_id uuid REFERENCES companies`（回填 kunzz 后 `SET NOT NULL`）、`username varchar(20) CHECK (username ~ '^[a-z0-9]{2,20}$')`、
    `status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('pending','active','rejected','disabled'))`（`email_verified_at IS NULL` 的回填 `pending`）、
    `company_role varchar(16) CHECK (company_role = 'superadmin')`、`platform_admin boolean NOT NULL DEFAULT false`、`must_change_password boolean NOT NULL DEFAULT false`、
    `temp_password_expires_at timestamptz`、`last_sign_in_at timestamptz`；`display_name` 改 `varchar(80)`；`DROP CONSTRAINT users_email_key`；两个部分唯一索引（「这里定下的事」第 4 条）。
  - `teams`：加 `company_id uuid REFERENCES companies`，回填 kunzz，`SET NOT NULL`。
  - `admin_actions(id bigint GENERATED ALWAYS AS IDENTITY PK, company_id uuid REFERENCES companies, actor_id uuid NOT NULL REFERENCES users, target_user_id uuid REFERENCES users, action varchar(40) NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`。
- [ ] **Step 4: 改 `UserRow`、`UserRepository`（COLUMNS 加新列）、`CompanyRepository`、`UserSummary`、`JdbcUserDirectory`**，再写 `TestAccounts`，把 `signedUp` 改成上面的做法（不再调注册接口）。
  `TestAccounts` 用 `PasswordEncoder` bean 算哈希，同意记录直接插 `consents`（列名照 `ConsentRepository`）。
- [ ] **Step 5: 跑全部后端测试**：`cd backend; ./gradlew test` → 全过（`signedUp` 不再依赖注册接口，老测试照旧）。

### Task 2: 申请加入公司，去掉自助注册

**Files:**
- Create: `backend/src/main/java/app/chat/identity/internal/UsernameSuggester.java`
- Create: `backend/src/main/java/app/chat/identity/internal/ApplicationService.java`、`CompanyController.java`
- Modify: `AccountService.java`（删 `register`、`resendVerification`、`verifyEmail`）、`AuthController.java`（删对应接口）、`Dtos.java`（删 `RegisterRequest`、`TokenRequest`）、`LoginThrottle.java`、
  `UserRepository.java`（删 `insert`、`markVerified`）、`backend/src/main/java/app/chat/shared/security/SecurityConfig.java`、`docs/api/openapi.yaml`
- Test: `backend/src/test/java/app/chat/identity/internal/UsernameSuggesterTests.java`（纯 JUnit）、`backend/src/test/java/app/chat/identity/ApplicationFlowTests.java`
- Modify tests: `AccountFlowTests.java` 里测注册、验证、重发的用例删掉（登录、忘记密码等留着，Task 3 再改）

**Interfaces:**
- Produces:
  - `static Optional<String> UsernameSuggester.base(String realName)`：按规格的规则（每个英文单词首字母；只有一个单词用整个单词；`-`、`'` 当分隔；非英文字母去掉；结果截到 20 字；不够 2 个字母或没有英文字母 → empty）。
  - `Optional<String> UsernameSuggester.suggest(UUID companyId, String realName)`：`base` 被占就试 `base2`、`base3`…（总长不超过 20）。
  - `static boolean UsernameSuggester.valid(String username)`。
  - `GET /api/companies/{code}` → `200 {code, name}`；不存在或停用 → 404 `company_not_found`。匿名可用。
  - `POST /api/companies/{code}/applications {displayName (1–80, trim 后非空), email, locale, policyVersion}` → 202 无内容。匿名可用（加进 `PUBLIC_POST`）。
    公司无效 404 `company_not_found`；policyVersion 不是当前版本 400 `policy_outdated`（沿用注册原来的码）；超限 429。
    同公司已有 pending 或非 rejected 的同邮箱账号：202，什么都不建。新建的申请记下同意隐私说明（沿用注册时的 consent 写法）。
  - `LoginThrottle.checkApply(String ip)`：计入 `mail:ip:` 桶。
  - 删掉的接口：`POST /api/auth/register`、`/api/auth/verify-email`、`/api/auth/resend-verification`（openapi 一起删）。

- [ ] **Step 1: 写 `UsernameSuggesterTests`**（`base` 的表驱动测试）：
  `HONG MING SOON`→`hms`；`Ali`→`ali`；`Lee Wei-Jie`→`lwj`；`O'Brien Sean`→`obs`；`  hong   ming  `→`hm`；`陈晨`→empty；`陈 Ming`→`ming`；`A`→empty；`José Ramos`→`jr`；
  `valid("hms2")` 真，`valid("h")`、`valid("HMS")`、`valid("h-s")` 假。
- [ ] **Step 2: 写 `ApplicationFlowTests`**：
  - `companyInfoIsPublic`：匿名 `GET /api/companies/kunzz` → 200，`name`=`Kunzz`；`/api/companies/nosuch` → 404 `company_not_found`；停用的公司 → 404。
  - `applyCreatesPendingAccount`：申请后 `users` 里 status=`pending`、`password_hash` 为空、没发邮件（`mail.to(email)` 为空）。
  - `applyingTwiceCreatesOneRow`：`Hong@X.test ` 和 `hong@x.test` 各申请一次 → 都 202，只有一行。
  - `existingEmployeeEmailIsSilent`：已经是员工的邮箱申请 → 202，不建新行。
  - `rejectedCanApplyAgain`：把申请改成 rejected 后再申请 → 新的一行 pending。
  - `oldRegistrationIsGone`：`POST /api/auth/register` → 404 或 405（不再存在）。
  - `pendingCannotLogIn`：pending 账号用邮箱登录 → 401 `invalid_credentials`。
- [ ] **Step 3: 跑测试，确认失败**：`./gradlew test --tests '*UsernameSuggesterTests' --tests '*ApplicationFlowTests'`。
- [ ] **Step 4: 实现** `UsernameSuggester`、`ApplicationService.apply(String code, String displayName, String email, String locale, String policyVersion, String ip)`、`CompanyController`，删旧注册代码，改 SecurityConfig 和 openapi。
- [ ] **Step 5: 跑全部后端测试** → 全过。

### Task 3: 用户名登录、`/api/me` 新字段、忘记密码

**Files:**
- Modify: `AccountService.java`（`checkPassword` 改成 `checkLogin`）、`AuthController.java`、`Dtos.java`、`LoginThrottle.java`、`Sessions.java`、`MeController.java`、`docs/api/openapi.yaml`
- Test: `backend/src/test/java/app/chat/identity/LoginFlowTests.java`；改 `AccountFlowTests.java`、`InteractionFlowTests.java:258`（登录体改成 `username`）

**Interfaces:**
- Produces:
  - `LoginRequest(@NotBlank String username, @NotBlank String password)`（`username` 里也可以填老账号的邮箱）。
  - `UserRow AccountService.checkLogin(String rawLogin, String password)`：按「这里定下的事」第 11 条找账号；找不到、密码错、状态不是 active、公司停用 → 401 `invalid_credentials`；
    密码对但 `must_change_password` 且 `temp_password_expires_at` 已过 → 401 `temp_password_expired`（不计失败）。成功后 `touchSignIn`。
  - `Sessions.signIn(HttpServletRequest, UUID userId, boolean mustChangePassword)`：会话属性 `chat.mustChangePassword`；`static boolean Sessions.mustChangePassword(HttpSession)`；`static void Sessions.passwordChanged(HttpSession)`。
  - `Me(UUID id, String email, String displayName, String locale, String theme, boolean policyAccepted, String username, String companyName, boolean mustChangePassword, String role, boolean platformAdmin)`；
    `username` 是 `hms@kunzz` 或 null（老账号）；`role` 是 `"superadmin"` 或 `"employee"`。
  - `POST /api/auth/password/forgot {username}`（字段改名，规则同登录）：`must_change_password` → 409 `temp_password_unchanged`；其余 202。
  - 限流键：`login:id:<sha256(规范化标识)>`，IP 键不变。

- [ ] **Step 1: 写 `LoginFlowTests`**：
  - `usernameLoginIsCaseInsensitive`：`accounts.employee("kunzz","hms",…)`，用 `HMS@Kunzz` 登录 200；`GET /api/me` 的 `username`=`hms@kunzz`、`companyName`=`Kunzz`、`role`=`employee`、`mustChangePassword`=false。
  - `sameUsernameInTwoCompanies`：`hms@kunzz` 和 `hms@acme` 各自用自己的密码登录成功，`/api/me` 的 id 不同。
  - `legacyEmailLoginStillWorks`：`signedUp` 的账号用邮箱登录 200，`username` 为 null。
  - `emailOfUsernameAccountIsRejected`：有用户名的账号用邮箱登录 → 401 `invalid_credentials`。
  - `disabledAndDisabledCompanyLookTheSame`：停用账号、停用公司的账号、rejected 账号，密码对也是 401 `invalid_credentials`；连续 5 次后第 6 次 429（计入限流）。
  - `expiredTempPassword`：`must_change_password=true`、过期时间设成过去 → 401 `temp_password_expired`；密码错时还是 `invalid_credentials`。
  - `lastSignInIsRecorded`：登录后 `last_sign_in_at` 不为空。
  - `forgotPasswordByUsername`：`{username:"hms@kunzz"}` → 202 且邮件里有 `token=`；`must_change_password` 的账号 → 409 `temp_password_unchanged`；不存在的用户名 → 202。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现**，并把 `AccountFlowTests`、`InteractionFlowTests` 里的登录体从 `email` 改成 `username`。
- [ ] **Step 4: 跑全部后端测试** → 全过。

### Task 4: 必须先改密码

**Files:**
- Create: `backend/src/main/java/app/chat/identity/internal/PasswordChangeGate.java`
- Modify: `AccountService.java`、`MeController.java`、`Dtos.java`、`docs/api/openapi.yaml`
- Test: `backend/src/test/java/app/chat/identity/PasswordChangeGateTests.java`

**Interfaces:**
- Consumes: `Sessions.mustChangePassword(HttpSession)`、`Sessions.passwordChanged(HttpSession)`（Task 3）。
- Produces:
  - `PasswordChangeGate extends OncePerRequestFilter`，`@Component @Order(0)`（排在 Spring Security 过滤器链后面，所以能读到登录状态）。会话里 `chat.mustChangePassword` 为真时，除了下面这些都返回 403 `{"code":"password_change_required"}`（用和 `ApiException` 一样的 `ApiError` JSON）：
    `GET /api/me`、`POST /api/me/password/initial`、`POST /api/me/consents`、`POST /api/auth/logout`、`GET /api/auth/csrf`、`GET /api/privacy/policy`。WebSocket 握手 `/ws`（`realtime/internal/WebSocketConfig.java:39`）也挡。
  - `POST /api/me/password/initial {newPassword (10–128)}` → 204：设新密码、清 `must_change_password`、清过期时间、`Sessions.passwordChanged`，退出这个人的其他会话。不在必须改密码状态 → 409 `password_already_set`。

- [ ] **Step 1: 写 `PasswordChangeGateTests`**（用 `TestAccounts` 建 `must_change_password=true` 的账号并用它的密码登录）：
  - `gateBlocksEverythingElse`：`GET /api/teams` → 403 `password_change_required`；`GET /api/me` → 200 且 `mustChangePassword`=true；`GET /api/auth/csrf` 200。
  - `initialPasswordOpensTheGate`：`POST /api/me/password/initial` → 204；同一个客户端 `GET /api/teams` → 200；旧密码登录 401；新密码登录 200 且 `mustChangePassword`=false。
  - `initialPasswordOnlyOnce`：改完再调 → 409 `password_already_set`。
  - `shortPasswordRejected`：9 位 → 400 `validation_failed`。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现过滤器和接口。**
- [ ] **Step 4: 跑全部后端测试** → 全过。

### Task 5: 管理后台：审批申请

**Files:**
- Create: `backend/src/main/java/app/chat/identity/internal/TempPasswords.java`、`AdminAccess.java`、`AdminActions.java`、`AdminService.java`、`AdminController.java`、`AdminDtos.java`、`AccountEmails.java`
- Modify: `backend/src/main/java/app/chat/shared/mail/Mailer.java`、`SmtpMailer.java`、`backend/src/test/java/app/chat/support/RecordingMailer.java`、`docs/api/openapi.yaml`
- Test: `backend/src/test/java/app/chat/identity/AdminApplicationsTests.java`

**Interfaces:**
- Produces:
  - `TempPasswords.generate()` → 12 位（Global Constraints 的字符集）；`TempPasswords.TTL = Duration.ofHours(72)`。
  - `Mailer.deliver(MailMessage)` → `boolean`（`send` 改成调用它的默认方法）。`RecordingMailer` 加 `String username(String email)`、`String tempPassword(String email)`：
    从最近一封发给这个邮箱的纯文本里按 `(?:用户名|Username)[:：]\s*(\S+)`、`(?:临时密码|Temporary password)[:：]\s*(\S+)` 取。
  - `AccountEmails.credentials(UserRow user, String companyCode, String tempPassword)` → `MailMessage`：按 `user.locale()` 中英；纯文本里一行一项，带上面两个标签、登录地址 `${chat.public-url}/login`、过期时间、「第一次登录要改密码」。用 `AuthEmails.build` 出 HTML。
    `AccountEmails.usernameAssigned(UserRow user, String companyCode)`（Task 6 用）。
  - `UUID AdminAccess.requireSuperadmin(UUID userId)` → 返回公司 id；不是 active 的超级管理员 → 404 `not_found`。
  - `AdminActions.record(UUID companyId, UUID actorId, UUID targetUserId, String action)`；action 取值：`approve`、`reject`、`edit_application`、`resend_password`、`disable`、`enable`、`assign_username`、`rename`、`grant_superadmin`、`revoke_superadmin`、`create_company`、`disable_company`、`enable_company`、`edit_email`。
  - 接口（都只看自己公司；对象不在本公司 → 404 `application_not_found` / `employee_not_found`）：
    - `GET /api/admin/applications` → `[{id, displayName, email, locale, appliedAt, suggestedUsername (可以为 null)}]`，按申请时间先后。
    - `PATCH /api/admin/applications/{id} {displayName?, email?}` → 改后的那一项；邮箱和本公司别人重了 409 `email_taken`。
    - `GET /api/admin/usernames/check?username=` → `{valid, available}`。
    - `POST /api/admin/applications/{id}/approve {username}` → 200 `{userId, username: "hms@kunzz", mailSent}`；用户名不合格 400 `validation_failed`，被占 409 `username_taken`。账号 `active`、`must_change_password`、过期时间 = 现在 + 72h、临时密码哈希存进 `password_hash`，发 `credentials` 邮件。
    - `POST /api/admin/applications/{id}/reject` → 204，状态 `rejected`，不发邮件。
  - 申请行用 `SELECT … FOR UPDATE` 锁住再批准，第二次批准时已不是 pending → 404 `application_not_found`。

- [ ] **Step 1: 写 `AdminApplicationsTests`**（`accounts` 建 `acme` 公司和它的超级管理员；申请走 `POST /api/companies/acme/applications`）：
  - `listShowsSuggestion`：申请人 `HONG MING SOON` → `suggestedUsername`=`hms`；已有 `hms` 员工时 = `hms2`；`陈晨` → null。
  - `approveSendsCredentials`：批准 → 200、`username`=`hms@acme`、`mailSent`=true；`mail.tempPassword(email)` 是 12 位且只含规定字符；用 `hms@acme` + 临时密码登录 200，`mustChangePassword`=true。
  - `approvingTwiceSendsOneMail`：同一申请批准两次 → 第二次 404 `application_not_found`，`mail.to(email)` 只有 1 封。
  - `approveWithTakenUsernameIs409`：用户名 `hms` 已被占 → 409 `username_taken`；`"H S"` → 400。
  - `editBeforeApprove`：改真名和邮箱后批准，邮件发到新邮箱。
  - `rejectSendsNothing`：拒绝 → 204，没邮件，从列表里消失。
  - `employeesCannotSeeAdmin`：普通员工 `GET /api/admin/applications` → 404。
  - `otherCompanysApplicationIs404`：kunzz 的超级管理员批准 acme 的申请 id → 404，申请还是 pending。
  - `tempPasswordNotLogged`：用 `OutputCaptureExtension` 抓批准时的日志，不含临时密码。
  - `mailFailureIsReported`：让 `RecordingMailer` 对某个邮箱返回 false（加 `failFor(String email)`）→ 批准 200、`mailSent`=false，账号已 active。
  - `actionsAreRecorded`：批准、拒绝后 `admin_actions` 各有一行，actor 是超级管理员。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现。** openapi 加这些接口和 `ApiError` 码。
- [ ] **Step 4: 跑全部后端测试** → 全过。

### Task 6: 管理后台：员工、停用踢下线、改名、补用户名、指定超级管理员

**Files:**
- Modify: `AdminService.java`、`AdminController.java`、`AdminDtos.java`、`AccountService.java`（`updateProfile` 去掉 `displayName`）、`Dtos.java`（`UpdateMeRequest` 去掉 `displayName`）、`MeController.java`
- Modify: `backend/src/main/java/app/chat/identity/UserEvents.java`（加 `AccessRevoked`）
- Create: `backend/src/main/java/app/chat/realtime/internal/SocketKicker.java`（以及在 realtime 的 WebSocket 配置里注册它）
- Modify: `docs/api/openapi.yaml`、`docs/events.md`
- Test: `backend/src/test/java/app/chat/identity/AdminEmployeesTests.java`；改 `InteractionFlowTests.profileChangesReachTeammatesAndMyOtherDevices`

**Interfaces:**
- Consumes: Task 5 的 `AdminAccess`、`AdminActions`、`TempPasswords`、`AccountEmails`。
- Produces:
  - `UserEvents.AccessRevoked(UUID userId)`。停用、重发临时密码、公司停用（Task 7）时发布。
  - `SocketKicker`：realtime 里的 `WebSocketHandlerDecoratorFactory`，按用户 id 记住打开的 `WebSocketSession`，`@EventListener on(AccessRevoked)` 关掉这个人的全部连接（`CloseStatus.POLICY_VIOLATION`）。
  - 接口：
    - `GET /api/admin/employees` → `[{id, displayName, username (null=老账号), email, status (active|disabled), superadmin, mustChangePassword, lastSignInAt, createdAt}]`，不含 pending、rejected。
    - `PATCH /api/admin/employees/{id} {displayName (1–80)}` → 改名，发布 `ProfileChanged(…, nameChanged=true)`（同团队的人收到 `user.updated`）。
    - `POST /api/admin/employees/{id}/resend-password` → `{mailSent}`：新临时密码、`must_change_password`、新的 72h，退出所有会话，发 `AccessRevoked` 和 `credentials` 邮件。老账号没有用户名 → 409 `username_required`。
    - `POST /api/admin/employees/{id}/disable` → 204：状态 `disabled`，退出所有会话，`AccessRevoked`。停用自己 → 409 `cannot_target_self`。
    - `POST /api/admin/employees/{id}/enable` → 204。
    - `PUT /api/admin/employees/{id}/username {username}` → `{username, mailSent}`：只给 `username IS NULL` 的账号（否则 409 `username_already_set`），发 `usernameAssigned` 邮件。
    - `PUT /api/admin/employees/{id}/superadmin {superadmin: boolean}` → 204。取消自己 → 409 `cannot_target_self`；取消最后一个 → 409 `last_superadmin`。
  - `PATCH /api/me` 只收 `locale`、`theme`（多给的 `displayName` 忽略，openapi 里去掉）。

- [ ] **Step 1: 写 `AdminEmployeesTests`**：
  - `listsOnlyOwnCompany`：kunzz 和 acme 各有员工，acme 超级管理员只看到 acme 的；pending 的不在里面。
  - `superadminCannotTouchAnotherCompany`：acme 超级管理员对 kunzz 员工 id 调 PATCH、resend、disable、enable、username、superadmin → 全部 404 `employee_not_found`，kunzz 员工数据不变。
  - `disableKicksSessions`：员工登录着，停用后他的客户端 `GET /api/me` → 401；再登录 401 `invalid_credentials`；恢复后能登录。
  - `disablingKicksOpenSockets`：员工用 `StompTestClient` 连着，停用后 1 秒内 `isConnected()` 为假。
  - `resendInvalidatesOldTempPassword`：重发两次，第一次的临时密码登录 401，第二次的能登录且 `mustChangePassword`=true。
  - `renameReachesTeammates`：员工和同事在一个团队、同事连着 STOMP，超级管理员改名 → 同事收到 `user.updated`，`displayName` 是新名字。
  - `selfRenameIsGone`：员工 `PATCH /api/me {displayName:"X", theme:"light"}` → 200，名字没变、主题变了。
  - `legacyEmailLoginStopsAfterUsername`：`signedUp` 的老账号补用户名 `chen` → 邮件里有 `chen@kunzz`；之后邮箱登录 401，`chen@kunzz` + 原密码登录 200。
  - `cannotRemoveLastOrSelf`：唯一的超级管理员取消自己 → 409 `cannot_target_self`；两个超级管理员 A、B，A 取消 B → 204，B 的 `/api/me` `role`=`employee`。
- [ ] **Step 2: 改 `InteractionFlowTests.profileChangesReachTeammatesAndMyOtherDevices`**：名字那一半改成超级管理员改名触发（参与者用 `accounts` 设成超级管理员），主题和语言那一半照旧。
- [ ] **Step 3: 跑测试，确认失败。**
- [ ] **Step 4: 实现**，events.md 在 `user.updated` 一行写明「超级管理员改名时发」。
- [ ] **Step 5: 跑全部后端测试** → 全过（包括 `ModularityTests`：realtime 只依赖 identity 根包的 `UserEvents`）。

### Task 7: 平台后台和启动时的管理员

**Files:**
- Create: `backend/src/main/java/app/chat/identity/internal/PlatformService.java`、`PlatformController.java`、`PlatformDtos.java`、`PlatformBootstrap.java`
- Modify: `backend/src/main/resources/application.yml`（`chat.platform-admin-email`、`chat.dev-admin.enabled`、`chat.dev-admin.file`，prod 配置里关掉）、`backend/src/test/java/app/chat/support/IntegrationTest.java`（测试属性 `chat.dev-admin.file=build/test-dev-admin.properties`）、`docs/api/openapi.yaml`、`docs/runbook.md`
- Test: `backend/src/test/java/app/chat/identity/PlatformTests.java`

**Interfaces:**
- Consumes: Task 5、6 的 `TempPasswords`、`AccountEmails`、`AdminActions`、`AccessRevoked`；`UsernameSuggester.suggest`。
- Produces:
  - `void AdminAccess.requirePlatformAdmin(UUID userId)`：不是平台管理员 → 404 `not_found`。
  - 接口：
    - `GET /api/platform/companies` → `[{id, code, name, employeeCount, pendingCount, disabled}]`。
    - `POST /api/platform/companies {code, name, adminName, adminEmail, adminUsername?, locale}` → 201 `{company, admin: {userId, username, mailSent}}`。`code` 不合格 400、已存在 409 `company_code_taken`；`adminUsername` 省略时用 `suggest`，建议不出来 → 400 `username_required`。
    - `GET /api/platform/companies/{id}/superadmins`、`GET /api/platform/companies/{id}/employees?q=`（只给 `id, displayName, username`，用来选人）。
    - `POST /api/platform/companies/{id}/superadmins {displayName, email, username?, locale}` → 201（同建公司时的第一个超级管理员）。
    - `PUT /api/platform/companies/{id}/superadmins/{userId}` → 204（把本公司已有员工设成超级管理员）。
    - `PATCH /api/platform/companies/{id}/superadmins/{userId} {email}`、`POST …/{userId}/resend-password` → `{mailSent}`。
    - `POST /api/platform/companies/{id}/disable`、`/enable` → 204。停用：`disabled_at`，所有员工退出会话并 `AccessRevoked`；注册链接 404；登录 401。
  - `PlatformBootstrap`：`ApplicationReadyEvent` 时按「这里定下的事」第 1、2 条处理。

- [ ] **Step 1: 写 `PlatformTests`**：
  - `onlyPlatformAdmin`：普通员工、超级管理员 `GET /api/platform/companies` → 404。
  - `createCompanyWithFirstAdmin`：建 `acme`（第一个超级管理员 `Tan Ah Kow`）→ 201，用户名 `tak@acme`，邮件里的临时密码能登录且 `role`=`superadmin`、`mustChangePassword`=true；`GET /api/companies/acme` 200。
  - `duplicateCodeIs409`、`badCodeIs400`（`Acme`、`a`）。
  - `disableCompanyLocksEveryone`：停用后员工的会话 401、登录 401 `invalid_credentials`、`GET /api/companies/acme` 404；恢复后能登录。
  - `promoteExistingEmployee`：`PUT …/superadmins/{userId}` 后那人 `role`=`superadmin`。
  - `fixSuperadminEmail`：改邮箱后重发，邮件到新邮箱。
  - `devAdminBootstrap`：测试启动后 `build/test-dev-admin.properties` 存在，用里面的密码登录 `admin@dev` → `platformAdmin`=true、`role`=`superadmin`。
  - `platformAdminEmailBootstrap`：用 `ApplicationContextRunner` 或直接调 `PlatformBootstrap.promoteConfiguredAdmin(String email)`：kunzz 里这个邮箱的账号变成平台管理员和超级管理员；调两次不出错。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现。** runbook 写：正式环境设 `PLATFORM_ADMIN_EMAIL`、`SPRING_PROFILES_ACTIVE=prod`（关掉 dev 管理员）。
- [ ] **Step 4: 跑全部后端测试** → 全过。

### Task 8: 公司之间隔开（团队、邀请）

**Files:**
- Modify: `backend/src/main/java/app/chat/team/internal/TeamRepository.java`（`create` 带 `companyId`，加 `findCompany`）、`TeamService.java:43`、`InviteService.java:66,77`、`SecurityConfig.java:41`、`docs/api/openapi.yaml`
- Modify docs: `docs/adr/0010-tenant-isolation.md`（补一句：团队属于公司，邀请只在同公司内有效）
- Test: `backend/src/test/java/app/chat/team/TeamFlowTests.java`

**Interfaces:**
- Consumes: `UserSummary.companyId`（Task 1）。
- Produces: `UUID TeamRepository.create(String name, UUID createdBy, UUID companyId)`、`Optional<UUID> TeamRepository.findCompany(UUID teamId)`；`InviteService.preview/accept` 先查公司，不同 → 404 `invite_not_found`（在检查链接有效之前，免得用 410 / 404 的区别探出链接是否存在）。

- [ ] **Step 1: 在 `TeamFlowTests` 加测试、改测试**：
  - `teamBelongsToCreatorsCompany`：acme 员工建团队 → `teams.company_id` 是 acme。
  - `otherCompanyCannotPreviewOrAccept`：kunzz 团队的邀请，acme 员工预览 → 404 `invite_not_found`、接受 → 404，团队成员数不变；响应里没有团队名。
  - `anonymousPreviewNeedsLogin`：匿名 `GET /api/invites/{token}` → 401（改掉 `inviteLinkLetsSomeoneJoin` 里原来断言匿名 200 的那段）。
  - `usernamesRepeatAcrossCompanies` 已在 Task 3 测过，这里不重复。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现**，SecurityConfig 去掉 `GET /api/invites/*` 的 permitAll。
- [ ] **Step 4: 跑全部后端测试** → 全过。

### Task 9: 隐私说明更新

**Files:**
- Modify: `backend/src/main/resources/application.yml`（`chat.privacy.policy-version: "2026-12-05"`）、`frontend/src/i18n/zh.ts`、`frontend/src/i18n/en.ts`（`privacy.sections` 加一段）

- [ ] **Step 1: 起草新的一段**（中英各一），内容只写规格「隐私说明」那五点：收集真名和邮箱用来审核；头像只给同公司的人看；用户名怎么来（真名首字母 + 公司 ID，管理员可以改）；
  超级管理员能看到真名、邮箱、用户名、账号状态、最后登录时间，看不到聊天内容；管理操作会被记录。大白话，每段不超过 4 句。
- [ ] **Step 2: 改版本号**，跑 `cd backend; ./gradlew test`（测试里的 `policyVersion` 都从接口读，不应该有写死的旧版本；有就改成读接口）。
- [ ] **Step 3: 把起草的文字标进交付说明，等用户看过再定。**

### Task 10: 前端：登录、忘记密码、设置新密码、守卫，去掉注册页

**Files:**
- Modify: `frontend/src/api/types.ts`（`Me` 加字段）、`frontend/src/api/account.ts`、`frontend/src/lib/errors.ts`（新错误码）、`frontend/src/app/guards.tsx`、`frontend/src/router.tsx`
- Modify: `frontend/src/auth/LoginPage.tsx`（字段「用户名」，去掉注册链接和「重发验证邮件」）、`ForgotPasswordPage.tsx`（字段「用户名」）、`frontend/src/teams/JoinPage.tsx`（没登录 → 去 `/login?next=/invite/…`，去掉注册链接；404 显示「邀请不存在」）
- Create: `frontend/src/auth/SetPasswordPage.tsx`
- Delete: `frontend/src/auth/RegisterPage.tsx`、`CheckEmailPage.tsx`、`VerifyEmailPage.tsx`
- Modify: `frontend/src/i18n/zh.ts`、`en.ts`（删 `auth.register*` 等，加新文字）、`frontend/src/auth/auth.test.tsx`

**Interfaces:**
- Consumes: Task 3、4、8 的接口。
- Produces:
  - `Me` 类型加 `username: string | null; companyName: string; mustChangePassword: boolean; role: 'employee' | 'superadmin'; platformAdmin: boolean`。
  - `useLogin()` 发 `{ username, password }`；`useSetInitialPassword()` → `POST /api/me/password/initial`，成功后刷新 `useMe`；`forgotPassword(username)`。删 `useVerifyEmail`、`register`、`resendVerification`。
  - `RequireAuth`：`me.mustChangePassword` 为真且当前不在 `/set-password` → `<Navigate to="/set-password" replace />`（在检查同意隐私之前）。`/set-password` 放在 AppShell 外面，和 `/consent` 一样包 `RequireAuth`。
  - 新错误码文字：`temp_password_expired`「临时密码已过期，请联系管理员重新发送」、`temp_password_unchanged`「你还没改过临时密码，请联系管理员重新发送」、`password_change_required`、`invite_not_found`「邀请不存在」、`invalid_credentials` 改成「用户名或密码不对。」。

- [ ] **Step 1: 改 `auth.test.tsx`**（用现有的 `renderAt(path, handler)`）：
  - 删掉注册相关用例（如 `keeps the sign-up button disabled until the privacy notice is accepted`）。
  - `logs in with a username`：在「用户名」框填 `hms@kunzz`，断言请求体 `{ username: 'hms@kunzz', password }`。
  - `shows the expired temp password message`：登录返回 401 `temp_password_expired` → 页面出现「临时密码已过期，请联系管理员重新发送」。
  - `sends must-change users to set-password`：`/api/me` 返回 `mustChangePassword: true`，打开 `/t/x` → 出现「设置新密码」标题。
  - `set-password needs matching passwords`：两次不一样 → 显示不一致提示且不发请求；一样 → 发 `{ newPassword }`，之后到 `/`。
  - `invite page sends guests to login`：没登录打开 `/invite/abc…` → 跳到 `/login?next=%2Finvite%2Fabc…`。
  - `forgot password asks for a username`：409 `temp_password_unchanged` → 显示「请联系管理员重新发送」那句。
- [ ] **Step 2: 跑测试，确认失败**：`cd frontend; npx vitest run src/auth`。
- [ ] **Step 3: 实现。** `SetPasswordPage` 照 `ResetPasswordPage` 的样子（两个密码框、最少 10 位），页面上写「这是你第一次登录，先设一个自己的密码」；右上角能退出。
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 11: 前端：申请加入页 `/join/:code`

**Files:**
- Create: `frontend/src/api/companies.ts`、`frontend/src/auth/ApplyPage.tsx`
- Modify: `frontend/src/router.tsx`、`frontend/src/i18n/zh.ts`、`en.ts`、`frontend/src/auth/auth.test.tsx`

**Interfaces:**
- Produces: `useCompany(code)`（`GET /api/companies/{code}`）、`apply(code, { displayName, email, locale, policyVersion })`。路由 `/join/:code` 用 `GuestOnly` 包。

- [ ] **Step 1: 写测试**（`auth.test.tsx`）：
  - `apply page shows the company`：`/join/kunzz` 显示「申请加入 Kunzz」。
  - `invalid company link`：404 → 显示「链接无效」，没有表单。
  - `apply sends name and email`：填「真名」「邮箱」、勾隐私说明 → 请求体有 `displayName`、`email`、`locale`、`policyVersion`；之后显示「已提交，审核通过后会把登录信息发到 {邮箱}」。没勾隐私说明时按钮不能点。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现**：照 `AuthLayout` 的样子；真名框 `maxLength={80}`，下面一行说明「填身份证或护照上的名字，公司用它生成你的用户名」；语言选择沿用登录页的；没有密码框。
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 12: 前端：管理后台 `/admin`

**Files:**
- Create: `frontend/src/api/admin.ts`、`frontend/src/admin/AdminPage.tsx`、`ApplicationsTab.tsx`、`EmployeesTab.tsx`、`frontend/src/styles/admin.css`、`frontend/src/admin/admin.test.tsx`
- Modify: `frontend/src/router.tsx`（`/admin` 在 AppShell 里）、`frontend/src/app/guards.tsx`（`RequireSuperadmin`：不是就显示和未知地址一样的处理，`HomeRedirect`）、`frontend/src/app/AppShell.tsx:94`（`rail-bottom` 里给超级管理员加「管理后台」图标链接）、`frontend/src/ui/icons.tsx`、`i18n/zh.ts`、`en.ts`

**Interfaces:**
- Consumes: Task 5、6 的接口。
- Produces: `useApplications()`、`useEmployees()`、`checkUsername(u)`、`approve(id, username)`、`reject(id)`、`editApplication(id, patch)`、`renameEmployee`、`resendPassword`、`disable`、`enable`、`assignUsername`、`setSuperadmin`；
  成功后让相应的查询失效。两个标签用地址记住：`/admin`（申请）和 `/admin?tab=employees`。

- [ ] **Step 1: 写 `admin.test.tsx`**：
  - `approve uses the suggested username`：列表里 `HONG MING SOON` 的用户名框是 `hms`，后面显示 `@kunzz`；点「批准」→ 请求体 `{ username: 'hms' }`；行消失，提示「已批准，登录信息发到 …」。
  - `username check shows taken`：改成 `abc`，停 300ms 后 `check` 返回 `available:false` → 框下面「已被占用」，「批准」按钮不能点。
  - `chinese name needs a username`：`suggestedUsername: null` → 框是空的，「批准」不能点，旁边提示「没有英文字母，请手动填写」。
  - `mail failure is shown`：批准返回 `mailSent:false` → 提示「邮件没发出去，稍后在员工列表里点重发」。
  - `reject asks first`：点「拒绝」出确认弹窗（`ui/Dialog.tsx`），确认后才发请求。
  - `employees show sign-in state`：`lastSignInAt:null` → 「还没登录过」；`mustChangePassword:true` → 「还没改密码」；否则「最后登录 {时间}」。
  - `disable asks first`：停用要确认；自己那一行没有「停用」「取消超级管理员」。
  - `rail shows admin only to superadmins`：`role:'employee'` 时侧栏没有「管理后台」，`superadmin` 时有。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现。** 名字完整显示、可以换行（规格「长名字」）。用户名框旁边固定显示 `@{公司ID}`（从 `me.username` 取 `@` 后面那段）。表格窄屏时变成卡片列表（沿用成员页的做法）。
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 13: 前端：平台后台 `/platform`

**Files:**
- Create: `frontend/src/api/platform.ts`、`frontend/src/platform/PlatformPage.tsx`、`CompanyDialog.tsx`、`frontend/src/platform/platform.test.tsx`
- Modify: `frontend/src/router.tsx`、`frontend/src/app/guards.tsx`（`RequirePlatformAdmin`）、`frontend/src/app/AppShell.tsx`（平台管理员的侧栏多一个「平台」图标）、`i18n/zh.ts`、`en.ts`

**Interfaces:**
- Consumes: Task 7 的接口。

- [ ] **Step 1: 写 `platform.test.tsx`**：
  - `lists companies`：显示公司 ID、名字、员工数、等审核数、状态。
  - `create company`：填公司 ID `acme`、名字、第一个超级管理员真名和邮箱 → 请求体对；公司 ID 填 `Acme` 时本地就提示格式（小写字母、数字、`-`，2–20 个字）。成功后显示「已建好，登录信息发到 …」。
  - `disable company asks first`：确认弹窗写明「这家公司所有人马上不能登录」。
  - `superadmin list actions`：展开一家公司 → 超级管理员列表，有「改邮箱」「重发临时密码」；「从员工里指定」能搜员工名字并选择。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现**（页面上不出现任何聊天内容入口）。
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 14: 前端：个人资料里名字只读

**Files:**
- Modify: `frontend/src/profile/ProfilePage.tsx`（去掉 `MAX_NAME` 和改名表单）、`frontend/src/api/account.ts`（`useUpdateMe` 不再发 `displayName`）、`i18n/zh.ts`、`en.ts`
- Test: `frontend/src/profile/profile.test.tsx`（新建）

- [ ] **Step 1: 写测试**：
  - `name is read-only`：页面显示真名、`hms@kunzz`、`Kunzz`、邮箱，都不是输入框；真名下面有「名字由公司管理员管理」。
  - `legacy account without username`：`username:null` → 用户名那一行写「还没有用户名，请联系管理员」。
  - `theme still saves`：换主题仍然发 `PATCH /api/me`，请求体里没有 `displayName`。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现。** 真名完整显示、可以换行。头像上传在计划 B。
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 15: 种子脚本和 e2e

**Files:**
- Modify: `deploy/dev/seed-accounts.mjs`、`frontend/e2e/helpers.ts`、`frontend/e2e/chat.spec.ts`、`frontend/e2e/files.spec.ts`
- Create: `frontend/e2e/signup.spec.ts`

**Interfaces:**
- Consumes: 开发管理员文件 `backend/data/dev-admin.properties`（Task 7），申请、批准、设新密码接口。
- Produces（`helpers.ts`）：
  - `devAdminPassword()`：读 `../backend/data/dev-admin.properties` 的 `password=`；文件不在时抛错「先启动后端」。
  - `credentialsFromMail(request, email)` → `{ username, tempPassword }`（Mailpit，按 Task 5 的两个标签取）。
  - `newEmployee(request, displayName)` → `{ username, password: PASSWORD, email }`：以 `admin@dev` 登录（独立的 `APIRequestContext`）、`POST /api/companies/dev/applications`、在申请列表按邮箱找到、批准（用户名 `e` + 时间戳后 8 位）、读邮件、用临时密码登录、`POST /api/me/password/initial` 设成 `PASSWORD`。
  - `signInThroughUi(page, username, password)`。删 `registerThroughUi`、`verificationToken`。

- [ ] **Step 1: 改种子脚本**：先用 `ACCOUNTS` 里的邮箱登录（用户的开发库里陈晨、王芳是老账号，这条路照旧能走）；登录不了时（全新数据库）：以 `admin@dev` 登录 →
  在 kunzz 加超级管理员陈晨（`POST /api/platform/companies/{kunzzId}/superadmins`，用户名 `chenchen`）→ 读邮件 → 临时密码登录 → 设成 `ACCOUNTS` 里的密码；
  王芳走 `/api/companies/kunzz/applications` 申请，由陈晨批准（用户名 `wangfang`）→ 同样改密码。`ACCOUNTS` 加 `username` 字段。之后建团队、邀请照旧。
- [ ] **Step 2: 改 `chat.spec.ts`、`files.spec.ts`**：两个人都用 `newEmployee` + `signInThroughUi`（都在 `dev` 公司，所以能互相邀请），名字改成带时间戳的唯一名字（比如 `陈晨 ${stamp}`），断言里用同一个变量。
- [ ] **Step 3: 写 `signup.spec.ts` 完整流程**：新设备打开 `/join/dev` → 填真名 `Hong Ming Soon {stamp}`、邮箱、勾隐私说明、提交 → 看到「已提交」；
  另一台设备 `admin@dev` 登录 → 侧栏「管理后台」→ 申请列表按邮箱找到那一行，用户名框有建议值 → 「批准」；从 Mailpit 读用户名和临时密码；
  新人设备在登录页填用户名和临时密码 → 到「设置新密码」→ 两次新密码 → 进到欢迎页（`/welcome`）；个人资料页显示用户名和 `Dev`。
  再加一条：别的公司员工打开 dev 团队的邀请链接 → 「邀请不存在」（先用平台接口建一家 `e2e{stamp}` 公司和它的超级管理员，用他登录）。
- [ ] **Step 4: 跑**：后端重启后 `node deploy/dev/seed-accounts.mjs`（应输出账号已就绪，不报错），`cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e` → 全过。
  收不到邮件时按 CLAUDE.md 清 Redis 的 `chat:limit:mail:*`。

### Task 16: 文档

**Files:**
- Create: `docs/adr/0017-companies-and-approval.md`
- Modify: `docs/adr/README.md`、`README.md`、`docs/architecture.md`、`docs/design.md`、`docs/runbook.md`、`CLAUDE.md`、`CHANGELOG.md`

- [ ] **Step 1: 写 ADR-0017**（格式 `# ADR-0017：公司隔离和审批注册`，状态/日期，决定/原因/代价和放弃的方案）：同库加公司列（规格「做法」三选一和理由）、审批代替自助注册、用户名规则、必须改密码的过滤器、邀请只在同公司有效、dev 管理员文件。README 表加一行。
- [ ] **Step 2: 改 README、architecture、design、runbook 里关于注册的段落**：注册改成 HR 发 `/join/{公司ID}` 链接；runbook 写 `PLATFORM_ADMIN_EMAIL`、prod 必须开 `prod` 配置、建第一家公司的步骤。
- [ ] **Step 3: 改 CLAUDE.md「踩过的坑」**：e2e 和种子脚本靠 `backend/data/dev-admin.properties`（后端第一次启动生成，删了重启会重新生成）；e2e 的新人在 `dev` 公司；登录写 `用户名@公司ID`；老账号仍可用邮箱登录；
  「模块」一句话里 identity 加「公司、申请、管理后台、平台后台」。
- [ ] **Step 4: CHANGELOG「未发布」**（用户能看懂的话）：
  - 新增：申请加入公司（`/join/公司ID`）、管理后台审批和员工管理、平台后台、第一次登录必须改密码、几家公司完全隔开。
  - 变更：登录填用户名（如 `hms@kunzz`）；名字由公司管理员管理，自己不能改；邀请链接只给同公司的人，没登录先去登录；隐私说明更新，下次登录要重新同意。
  - 移除：自助注册和邮箱验证。
- [ ] **Step 5: 全部检查跑一遍**（后端、前端、e2e）→ 全过。
