# 聊天不需要团队、团队由管理员管 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 私聊和小群变成全公司范围、不属于任何团队；团队只放频道，只有管理员能建团队和管成员；去掉访客和团队邀请链接。

**Architecture:** V10 让私聊和小群的 `team_id` 为空，去重改成全公司范围。conversation 模块新增「聊天」接口（列表、打开、加人按公司在职账号检查），
identity 的 `UserDirectory` 加通讯录和管理员判断，在线状态和资料推送改成全公司，搜索改成全局。team 模块的写操作只给管理员，
去掉邀请、访客、自己退出、最后一人删团队。前端加 `/chat`，左栏分「聊天」和「团队」，管理后台加「团队」页。

**Tech Stack:** Spring Boot 4 / Java 25 / Spring Modulith / JdbcClient / Flyway / Redis；React + TS + Vite + TanStack Query；Vitest；Playwright（Edge）。

**Spec:** docs/superpowers/specs/2026-12-05-company-chats-admin-teams-design.md

**Review process（用户要求提速）:** T1–T4（后端：数据、权限）每个任务单独审查；T5、T6（前端、e2e、文档）做完后一起审查一次；最后整体审查一次。

## Global Constraints

- 不提交（用户说提交时才提交，一次提交）；不 stash、不 reset、不 checkout。
- 数据库只加新脚本 `V10__company_chats.sql`，不改旧脚本。
- 不是会话成员一律 404；是成员但权限不够 403（ADR-0010）。团队管理：普通用户对自己所在的团队 403，对别的团队或不存在的团队 404。
- 管理员 = `users.company_role = 'superadmin'`（接口角色值不变）。团队角色只剩 `admin`（界面叫「负责人」）和 `member`。
- 私聊和小群：开的时候选 1–8 个人（不含自己），都必须是 kunzz 的在职账号（`UserRepository.isActive` 的意思：有密码、未停用、在 kunzz）。
- 不把消息内容写进日志（ADR-0011）。
- 前端：不写分号、单引号、一行 120–130 字左右，不跑 prettier；文字 zh.ts 和 en.ts 都加；注释中文大白话。
- 改接口或事件，同时改 `docs/api/openapi.yaml` 和 `docs/events.md`；用户看得到的变化在 CHANGELOG「未发布」记一条。
- 隐私说明内容变了（同事能看到你的邮箱）：`chat.privacy.policy-version` 从 `"2026-12-05"` 改成 `"2026-12-05.2"`。
- 聊天的推送地址 `/chat/c/{conversationId}`；频道照旧 `/t/{teamId}/c/{conversationId}`。

## Review Focus

1. 管理员管一个自己不在的团队时，任何接口都不能返回频道或消息内容（会话列表、搜索、附件下载、推送）。
2. 删团队、移出团队只影响这个团队的频道；私聊、小群、它们的附件文件一个都不能少。
3. 旧数据：同一组人在两个团队里各有私聊，V10 后两个都还在、消息都在，只有最近那个参与去重；之后再「打开私聊」返回的是它。
4. 停用的账号：选人框、通讯录看不到他；和他的 1 对 1 私聊不能发（接口 409，界面换成提示）；小群照常。
5. 一个人一个团队都不在：登录后首页、搜索、未读角标、桌面标题栏都正常，不转圈、不报错、不跳去不存在的页面。

每条都在下面对应任务里有测试。

---

### Task 1: V10 数据迁移

**Files:**
- Create: `backend/src/main/resources/db/migration/V10__company_chats.sql`
- Modify: `backend/src/test/java/app/chat/MigrationTests.java`（或现在放迁移测试的地方）

**Interfaces:**
- Produces: 表结构——`conversations.team_id` 可空，约束 `(type = 'channel') = (team_id IS NOT NULL)`；`conversation_members`、`messages`、
  `message_reactions`、`mentions`、`attachments` 的 `team_id` 可空；旧唯一索引 `conversations_member_key` 换成
  `conversations_chat_member_key ON conversations (member_key) WHERE team_id IS NULL AND member_key IS NOT NULL`；
  `team_members.role`、`invites.role` 的 CHECK 去掉 `guest`。

- [ ] **Step 1: 写失败的测试**（在 Flyway 跑到 V9 的库里造数据，再跑 V10；沿用现有迁移测试的做法）
  - `chatsLeaveTheirTeams`：V9 下团队里的一个私聊（含成员、消息、表情、@、附件），V10 后这些行的 `team_id` 全是 null，频道的照旧有值。
  - `duplicateChatsKeepNewestKey`：同一对人在两个团队里各有私聊，较新的 `last_message_at` 那个保留 `member_key`，另一个 `member_key` 为 null，两边消息数不变。小群同理。
  - `guestsBecomeMembers`：`team_members.role = 'guest'` → `'member'`；插入 `guest` 违反约束。
  - `channelNeedsTeam`：插入 `type='channel'` 且 `team_id` 为 null，或 `type='dm'` 且有 `team_id`，都违反约束。
- [ ] **Step 2: 跑测试确认失败** — `cd backend; ./gradlew test --tests '*MigrationTests*'`，预期 V10 相关断言失败。
- [ ] **Step 3: 写 `V10__company_chats.sql`**：先算重复（按 `member_key` 分组，`team_id` 非空的私聊和小群，`last_message_at DESC NULLS LAST, created_at DESC` 排第一的保留），
  把其余的 `member_key` 置空，再把私聊和小群及其子表的 `team_id` 置空，改约束和索引，guest → member。
- [ ] **Step 4: 跑测试确认通过**，再跑一次完整的 `./gradlew test`：此时其他测试会因为后端代码还按团队查私聊而失败的，记下来交给 T2（只要不是迁移本身报错）。

### Task 2: 全公司聊天（后端）

**Files:**
- Modify: `identity/UserDirectory.java` 和它的实现；`conversation/ConversationAccess.java`；`conversation/MessageEvents.java`；
  `conversation/internal/ConversationController.java`、`ConversationService.java`、`ConversationRepository.java`、`ConversationDtos.java`、
  `MessageService.java`、`MessageRepository.java`；`file/internal/AttachmentService.java`；`notification/internal/PushNotifier.java`；
  `docs/api/openapi.yaml`、`docs/events.md`
- Create: `identity/internal/DirectoryController.java`
- Test: Create `backend/src/test/java/app/chat/conversation/ChatFlowTests.java`；修 `MessagingFlowTests`、`InteractionFlowTests`、`FileFlowTests`、`NotificationFlowTests` 里按团队开私聊的地方

**Interfaces:**
- Consumes: T1 的表结构。
- Produces:
  - `UserDirectory`：`List<UserSummary> searchActive(String query, int limit)`（名字或邮箱包含 query，不分大小写，只要 kunzz 在职账号，按名字排）、
    `Set<UUID> activeUserIds()`、`boolean isAdmin(UUID userId)`。
  - `GET /api/users?query=&limit=`（默认 20，最多 50）→ `[{id, displayName, email, avatarUrl}]`，不含自己。
  - `GET /api/chats` → 我所在的私聊和小群，和团队会话列表同一种 `Conversation` 数据。
  - `POST /api/chats {userIds}` → 打开私聊或小群（去重：已有同一组人直接返回 200）。
  - `Conversation.teamId` 可为 null；`MessagePosted.teamId` 可为 null；`ConversationAccess.teamOf` 对聊天返回 `Optional.empty()`，
    `AttachmentService` 不再把空当成「找不到」，按会话成员判断，附件行 `team_id` 跟着会话。
  - 删掉 `POST /api/teams/{teamId}/direct`。
  - 1 对 1 私聊对方已停用：发消息、改消息、加表情 → 409 `recipient_inactive`。

- [ ] **Step 1: 写失败的测试 `ChatFlowTests`**
  - `twoPeopleWithNoTeamCanChat`：两个新员工（不在任何团队）`POST /api/chats` 开私聊、发消息，对方 `GET /api/chats` 看到它、未读 1。
  - `openingTheSamePeopleReturnsTheSameChat`：同一组人开两次返回同一个 id；小群同理。
  - `nonMemberGets404`：第三个人 `GET /api/conversations/{id}/messages` → 404。
  - `cannotChatWithInactiveOrUnknown`：对方停用、不存在、其他公司 → 400 `validation_failed`，字段 `userIds`。
  - `groupAddChecksCompanyNotTeam`：小群加一个不在任何团队的在职同事 → 成功；加停用账号 → 400。
  - `inactiveRecipientBlocksDm`：对方停用后发消息 → 409 `recipient_inactive`；小群里照常发。
  - `directoryFindsActiveColleagues`：`GET /api/users?query=` 按名字、邮箱都能找到；不含停用账号和自己；`limit=100` 只返回 50。
  - `chatAttachmentsWork`：私聊里上传、下载附件成功，非成员下载 404。
  - `chatPushLinksToChat`：私聊消息的推送地址是 `/chat/c/{id}`；频道的照旧。
- [ ] **Step 2: 跑测试确认失败**（`./gradlew test --tests '*ChatFlowTests*'`）。
- [ ] **Step 3: 实现**。仓库层：私聊去重查 `member_key` 且 `team_id IS NULL`，`ON CONFLICT` 换成新的部分唯一索引；聊天列表按会话成员查；
  `join` 等对频道才查团队角色。把其他按团队开私聊的测试改成用 `POST /api/chats`。
- [ ] **Step 4: 跑完整 `./gradlew test` 确认通过**（含 `ModularityTests`）。

### Task 3: 在线状态、资料推送全公司；全局搜索（后端）

**Files:**
- Modify: `team/TeamMembership.java`（删 `teammatesOf`）、`team/internal/TeamRepository.java`；`realtime/internal/PresenceController.java`、
  `PresenceTracker.java`、`ProfilePusher.java`；`search/internal/SearchController.java`、`SearchRepository.java`；openapi、events.md
- Test: 修 `SearchFlowTests`、在线状态相关测试（`InteractionFlowTests` 或现有位置）

**Interfaces:**
- Consumes: T2 的 `UserDirectory.activeUserIds()`。
- Produces:
  - `GET /api/presence` → 全公司在线的用户 id 列表（任何登录的人）。删掉 `/api/teams/{teamId}/presence`。
  - `presence.changed`、`user.updated` 推给全公司在职用户（不含自己）。
  - `GET /api/search?q=&...`（参数和返回同现在的团队搜索，命中项多一个可空的 `teamId`）→ 我所在的所有会话。删掉 `/api/teams/{teamId}/search`。

- [ ] **Step 1: 写失败的测试**
  - `presenceIsCompanyWide`：两个不同团队（或不在团队）的人，A 上线，B 的 `GET /api/presence` 含 A，B 的 WebSocket 收到 `presence.changed`。
  - `profileChangeReachesColleaguesWithoutTeam`：A 改名，只和 A 有私聊的 B 收到 `user.updated`。
  - `searchFindsChatsAndChannels`：搜到私聊里的消息和我所在频道的消息，搜不到别人的私聊和我不在的团队的频道。
  - `adminNotInTeamCannotSearchItsChannels`：管理员不在团队里，搜不到那个团队频道里的词。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现**：搜索只按 `conversation_members` 过滤（不再按 `m.team_id`）。
- [ ] **Step 4: 完整 `./gradlew test` 通过。**

### Task 4: 团队由管理员管（后端）

**Files:**
- Modify: `team/Role.java`（删 `GUEST`）、`team/TeamEvents.java`、`team/internal/TeamController.java`、`TeamService.java`、`TeamRepository.java`、`TeamDtos.java`；
  `conversation/internal/ConversationService.java`（`memberRemoved` 只退频道；删 GUEST 判断；建频道要负责人或「是成员的管理员」）、`TeamEventsListener.java`；
  `file/internal/FileMaintenance.java`、`AttachmentRepository.java`；`shared/security/SecurityConfig.java`（去掉邀请的公开路径，如有）；openapi、events.md
- Delete: `team/internal/InviteService.java`、`InviteRepository.java` 和邀请相关 DTO
- Test: Create `backend/src/test/java/app/chat/team/TeamAdminTests.java`；改写 `TeamFlowTests`

**Interfaces:**
- Consumes: T2 的 `UserDirectory.isAdmin`。
- Produces（都只给管理员）：
  - `GET /api/admin/teams` → `[{id, name, memberCount, leaders:[{id, displayName}]}]`（所有团队）
  - `POST /api/teams {name, memberIds?, leaderIds?}` → 201，自动建默认频道；创建人不自动加入（除非在 memberIds 里）
  - `PATCH /api/teams/{teamId} {name}`；`DELETE /api/teams/{teamId}`（删频道、频道消息、频道附件和磁盘文件）
  - `GET /api/teams/{teamId}/members`：成员照旧能看；管理员不是成员也能看（只返回成员，不含频道）
  - `POST /api/teams/{teamId}/members {userIds, role}`、`DELETE /api/teams/{teamId}/members/{userId}`、`PATCH /api/teams/{teamId}/members/{userId} {role}`
  - 删掉：团队邀请的全部接口、成员自己退出、最后一人走了删团队、最后一个负责人保护。
  - `TeamEvents.TeamDeleted` 在删除前发出，带团队里的频道成员，前端收到 `conversation.removed` 和 `team.removed`（新事件，写进 events.md）。

- [ ] **Step 1: 写失败的测试 `TeamAdminTests`**
  - `onlyAdminCreatesTeams`：普通用户 `POST /api/teams` → 403；管理员 → 201，团队有默认频道，`memberIds` 里的人在默认频道里。
  - `memberGets403OthersGet404`：普通成员改自己团队的名 → 403；改别的团队 → 404；不存在的 → 404。
  - `adminManagesWithoutSeeingChannels`：管理员不在团队里：能加人、移人、设负责人、改名；`GET /api/teams/{id}/conversations` → 404；建频道 → 404；频道里的附件下载 → 404。
  - `leaderCreatesChannelsMembersCannot`：负责人建频道 201；成员 403。
  - `removedMemberLeavesChannelsKeepsChats`：移出团队后，那个团队的频道（含私有频道）收到 `conversation.removed`、看不到了；他的私聊和小群还在。
  - `deletingTeamKeepsChats`：团队里有频道附件，成员之间也有私聊附件；删团队后频道和频道附件文件没了，私聊和私聊附件文件都在。
  - `teamMayHaveNoLeaderOrMembers`：把唯一的负责人降级、移走最后一个人都成功，团队还在。
  - `invitesAreGone`：`POST /api/teams/{id}/invites` → 404 或 405；`role: guest` → 400。
- [ ] **Step 2: 确认失败。**
- [ ] **Step 3: 实现**，并改写 `TeamFlowTests` 里靠邀请加人的部分（改成管理员加人）。
- [ ] **Step 4: 完整 `./gradlew test` 通过。**

### Task 5: 前端

**Files:**
- Modify: `frontend/src/router.tsx`、`app/AppShell.tsx`、`app/guards.tsx`（`HomeRedirect` → `/chat`）、`api/conversations.ts`、`api/teams.ts`、`api/types.ts`、
  `chat/ConversationList.tsx`、`chat/ConversationPage.tsx`、`chat/ChatHome.tsx`、`chat/Composer.tsx`、`chat/dialogs.tsx`、`chat/realtime.ts`、`chat/lastOpened.ts`、
  `search/SearchPage.tsx`、`search/searchHitPath.ts`、`desktop/TitleBarSearch.tsx`、`desktop/DesktopTitleBar.tsx`（如在别处则按实际）、
  `desktop/useDesktopIntegration.ts`、`teams/MembersPage.tsx`、`admin/AdminPage.tsx`、`public/push-sw.js`（如需）、`i18n/zh.ts`、`en.ts`、
  `backend/src/main/resources/application.yml`（policy-version）
- Create: `chat/ChatsPage.tsx`（`/chat` 布局：聊天列表 + 会话）、`chat/NewChatDialog.tsx`、`admin/TeamsTab.tsx`、`admin/TeamDialog.tsx`、`api/users.ts`、`api/chats.ts`
- Delete: `teams/WelcomePage.tsx`、`teams/CreateTeamPage.tsx`、`teams/InvitesPage.tsx`、`teams/JoinPage.tsx`（`/invite/:token` → 跳 `/`）
- Test: 新增和修改 vitest（chat、admin、search、desktop、auth 里相关的）

**Interfaces:**
- Consumes: T2–T4 的接口。
- Produces: 路由 `/chat`、`/chat/c/:conversationId`；`/t/:teamId/c/:conversationId` 只放频道；查询 key `['chats']`、`['users', query]`、`['presence']`、`['search', …]`、`['admin', 'teams']`。

- [ ] **Step 1: 写失败的测试**
  - `homeGoesToChats`：登录后 `/` 去 `/chat`；一个团队都没有时页面正常显示「聊天」和空列表提示，不出现「创建团队」。
  - `newChatPicksColleagues`：新聊天框按输入调 `/api/users?query=`，选 1 人 `POST /api/chats` 后跳 `/chat/c/{id}`；选多人是小群。
  - `inactiveDmShowsNotice`：1 对 1 私聊的对方停用时，输入框换成「这个账号已停用」。
  - `teamPageHasOnlyChannels`：团队页没有私聊区块和邀请入口；成员不能建频道，负责人能。
  - `membersPageAdminControls`：团队成员页普通人只读；管理员在这里也能加人、移人、改负责人。
  - `teamRemovedGoesToChats`：正在看的团队收到 `team.removed` 时跳回 `/chat`，团队从左栏消失。
  - `oldInviteLinkGoesHome`：打开 `/invite/xxx` 跳到 `/`。
  - `adminTeamsTab`：管理员能在「团队」页建团队、改名、删除（要输入团队名确认）、加人、移人、设负责人；普通用户看不到入口。
  - `globalSearchOpensHit`：搜索结果点私聊里的消息跳 `/chat/c/{id}`，频道里的跳 `/t/{teamId}/c/{id}`；标题栏搜索在 `/chat` 也出现。
  - `unreadCountsChatsAndChannels`：桌面角标 = 聊天 + 各团队频道的未读，免打扰的不算。
  - `realtimeChatUpsert`：`conversation.added` 带 `teamId: null` 时进 `['chats']`，不报错。
  - `privacyMentionsEmail`：隐私说明里写了同事能看到你的名字、头像和邮箱（zh 和 en）。
- [ ] **Step 2: 跑 `npx vitest run` 确认失败。**
- [ ] **Step 3: 实现**；把 `Team` 这个 prop 在聊天组件里换成会话自己的信息（`teamId` 可空），频道和聊天共用消息组件。
- [ ] **Step 4: `cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全部通过。**

### Task 6: e2e 和文档

**Files:**
- Modify: `frontend/e2e/helpers.ts`、`chat.spec.ts`、`files.spec.ts`、`avatar.spec.ts`、`long-names.spec.ts`
- Create: `frontend/e2e/teams.spec.ts`；`docs/adr/0019-company-chats-admin-teams.md`
- Modify: `docs/adr/README.md`、`docs/adr/0010-tenant-isolation.md`（补一句指向 0019）、README、CLAUDE.md、`docs/runbook.md`、`docs/architecture.md`、`docs/design.md`（左栏草图）、CHANGELOG「未发布」

**Interfaces:**
- Consumes: T5 的界面；`DEV_ADMIN` 登录（helpers 里已有）。
- Produces: helpers 里 `adminCreatesTeam(request, name, memberIds, leaderIds?)`，换掉所有建团队、邀请的步骤。

- [ ] **Step 1: 改 e2e**
  - `chat.spec.ts`：两个新人不在任何团队里，从「新聊天」找到对方，实时聊天（原有的消息、@、表情、引用、编辑、撤回断言保留）。
  - `teams.spec.ts`：管理员建团队、加两个人、设一人为负责人；负责人建频道；成员在频道里发消息另一边看到；成员看不到「新建频道」。
  - `files.spec.ts`：私聊里发图片和文件，全局搜索找到它们。
  - `avatar.spec.ts`、`long-names.spec.ts`：建团队和私聊改用新方式，断言不变。
- [ ] **Step 2: 重启后端（先停 8080 上本工作区的进程，`PUBLIC_URL=http://192.168.50.17:5173`），清开发 Redis 的 `chat:limit:mail:*`，
  跑 `cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e`，全部通过。**
- [ ] **Step 3: 写文档**：ADR-0019（决定、原因、代价、放弃的 A 和 C）；CLAUDE.md「代码在哪」和「踩过的坑」里关于团队、邀请、e2e 怎么建团队的地方；
  runbook 加「管理员建团队、加人」；CHANGELOG「未发布」（新增：直接私聊任何同事、全局搜索、管理后台团队页；变更：团队由管理员管、隐私说明升版；移除：邀请链接、访客、欢迎页）。
- [ ] **Step 4: 再跑一次前端三项检查和 `./gradlew test`，全部通过。**
