# 频道改名、说明、公告模式、成员提示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 负责人能改频道名和说明、打开公告模式；团队加人 / 移人时「综合」里出现提示；都用系统消息记录。

**Architecture:** `PATCH /api/conversations/{id}` 改频道（name / topic / postPolicy），每改一项插一条系统消息（复用 `messages.system_event`），
给成员推 `conversation.changed`。发消息时按 `post_policy` 拦。conversation 模块的 `TeamEventsListener` 在默认频道里写成员提示。前端加「频道信息」弹窗和公告模式的输入框提示。

**Tech Stack:** Spring Boot + JdbcClient + Flyway；React + TanStack Query；Vitest；Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-channel-settings-announcements-design.md`

## Global Constraints

- 新脚本 `V21__channel_settings.sql`（V18–V20 留给通话分支；动手前 `git ls-tree origin/main` 和 `claude/calls` 确认最大版本号），不改旧脚本。
- 非成员 404；成员但不是负责人 403（ADR-0010）；JdbcClient（ADR-0014）；不把消息内容写进日志（ADR-0011）。
- 「负责人」= 团队角色 admin，或在团队里的公司管理员（superadmin）——和现在能建频道的规则一致（前端 `canCreateChannel`，后端建频道的检查）。
- 系统消息：不算未读、不发通知、搜不到、只读（已有的 `system_event` 处理全部沿用）。
- 改接口 / 事件同提交改 `docs/api/openapi.yaml`、`docs/events.md`；CHANGELOG「未发布」记一条。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；zh / en 文案都加；注释中文大白话。
- 子任务只在工作树分支本地提交；e2e 用单独的库和端口（见记忆 / CLAUDE.md：`chat_pins`、后端 8082、Vite 5174、`E2E_BASE_URL`）。

## Review Focus

1. 公告模式下，非负责人被拦在后端（不只是前端藏输入框）：直接调接口发消息 → 403；回复、带附件也一样。
2. 负责人身份变化（被降成成员 / 升成负责人）后，开着的页面上输入框能不能发跟着变（`TeamChanged` 已有刷新机制）。
3. 「综合」改名后：默认频道规则不变（不能退、不能删、新人自动加入），搜索和标题栏搜索显示新名字。
4. 成员提示只出现在默认频道，且团队删除时不出错；一次加多个人每人一行。
5. 重名：改成同团队已有频道的名字 → 409，弹窗里有提示，不关弹窗。

---

### Task 1: 后端——频道设置和公告模式

**Files:**
- Create: `backend/src/main/resources/db/migration/V21__channel_settings.sql`（`conversations.post_policy varchar(16) NOT NULL DEFAULT 'everyone' CHECK (post_policy IN ('everyone','leaders'))`）
- Modify: `backend/src/main/java/app/chat/conversation/internal/`（Controller、Service、Repository、DTO：`Conversation.postPolicy`；`MessageService` 发消息前查 post_policy）
- Modify: `docs/api/openapi.yaml`、`docs/events.md`
- Test: `backend/src/test/java/app/chat/conversation/InteractionFlowTests.java`（或新建 `ChannelSettingsTests.java`）

**Interfaces:**
- Produces: `PATCH /api/conversations/{id}`，请求 `{ name?: string, topic?: string | null, postPolicy?: 'everyone' | 'leaders' }`，返回 Conversation；
  400 `not_a_channel`、400 `validation_failed`（名字空或 >64、说明 >200）、403 `not_team_admin`（沿用现有码名，如有）、409 `channel_name_taken`。
- `Conversation.postPolicy: 'everyone' | 'leaders'`；发消息 403 `announcement_only`。
- `system_event.type` 新增：`channel_renamed {name}`、`topic_changed {}`、`post_policy_changed {postPolicy}`。
- 事件 `conversation.changed`：频道所有成员，`data = { name, topic, postPolicy }`。

- [ ] **Step 1: 写失败的测试** — `leaderRenamesChannelAndEveryoneSeesIt`（含系统消息和事件）；`topicCanBeSetAndCleared`；`membersCannotChangeChannelSettings`（403）、
  非成员 404、私聊 / 小群 400 `not_a_channel`、重名 409、长度 400；`announcementModeBlocksMembersButNotLeaders`（成员发消息 403 `announcement_only`，负责人能发，成员仍能点表情）；
  `defaultChannelStaysDefaultAfterRename`；三种系统消息都不算未读。
- [ ] **Step 2: 跑测试确认失败。**
- [ ] **Step 3: 实现。** 一次 PATCH 改多项时每项一条系统消息，按 name → topic → postPolicy 的顺序；值没变的项不写。
- [ ] **Step 4: `./gradlew test` 全部通过；改 openapi、events.md。**

### Task 2: 后端——成员变化提示

**Files:**
- Modify: `backend/src/main/java/app/chat/conversation/internal/TeamEventsListener.java`（`MemberJoined` / `MemberRemoved` 时在团队默认频道插系统消息）
- Modify: `docs/events.md`（说明）
- Test: 同 Task 1 的测试类

**Interfaces:**
- `system_event.type` 新增：`member_joined {userId}`、`member_left {userId}`；`senderId` = 那个成员本人。

- [ ] **Step 1: 写失败的测试** — 管理员把人加进团队 → 默认频道最后一条是 `member_joined`，其他成员 socket 收到 `message.created`；移出 → `member_left`；
  建团队时创建者不写提示；删团队不报错；不算未读。
- [ ] **Step 2–4:** 失败 → 实现（注意事件顺序：加入时先把人加进默认频道，再写提示，让新人也看得到）→ `./gradlew test` 通过。

### Task 3: 前端——频道信息、公告模式、系统消息文案

**Files:**
- Create: `frontend/src/chat/ChannelInfoDialog.tsx`
- Modify: `frontend/src/api/types.ts`（`postPolicy`、新 system_event 类型、`conversation.changed` 事件）、`frontend/src/api/conversations.ts`（`updateChannel(id, patch)`）
- Modify: `frontend/src/chat/realtime.ts`（`conversation.changed` → patch 缓存）、`ConversationPage.tsx`（频道标题变按钮；名字下面显示说明或人数；公告模式时输入框换成提示行）、
  `MessageItem.tsx`（新系统消息文案）
- Modify: `frontend/src/i18n/zh.ts`、`en.ts`、`frontend/src/styles/chat.css`、`CHANGELOG.md`
- Test: `frontend/src/chat/channelInfo.test.tsx`

- [ ] **Step 1: 写失败的测试** — 负责人打开频道信息能改名 / 说明 / 公告开关并发对请求；成员打开是只读；409 时弹窗里显示「这个团队已经有同名频道」且不关；
  收到 `conversation.changed` 标题和说明变；公告模式下成员看到提示行、没有输入框，负责人照常；五种系统消息文案（中英）：
  「某某把频道名改成了 ××」「某某修改了频道说明」「某某打开了公告模式」「某某关闭了公告模式」「××加入了团队」「××离开了团队」。
- [ ] **Step 2–4:** 失败 → 实现 → `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全部通过。
  文案：频道信息 / Channel info，频道名 / Channel name，频道说明 / Description，只有负责人能发消息 / Only leaders can post，
  只有负责人能在这里发消息 / Only team leaders can post here。CHANGELOG：「负责人可以给频道（包括「综合」）改名、写说明，还能打开公告模式（只有负责人能发消息）。有人加入或离开团队时，「综合」里会有提示。」

### Task 4: e2e

**Files:** Create `frontend/e2e/channel-settings.spec.ts`

- [ ] **Step 1:** 管理员用 `adminCreatesTeam` 建团队（负责人 L、成员 M）；L 打开「综合」→ 频道信息 → 改名「IT 大群」、写说明、打开公告模式；
  M 那边标题变成「IT 大群」、名字下面是说明、看到三行系统消息和「只有负责人能在这里发消息」、没有输入框；管理员再加一个人 N → M 看到「N 加入了团队」。
- [ ] **Step 2:** 用 `E2E_BASE_URL=http://localhost:5174` 跑（后端 8082 + Vite 5174，见 Global Constraints），单独跑 2–3 次，再跑全部。
