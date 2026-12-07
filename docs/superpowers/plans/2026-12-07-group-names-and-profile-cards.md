# 小群改名、点人看资料 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 小群可以改名（任何成员，所有人马上看到，聊天里有一行系统消息）；点私聊标题、群成员、消息旁的头像名字能看资料卡并直接发消息。

**Architecture:** 小群复用 `conversations.name`。新接口 `PUT /api/chats/{id}/name` 改名后插一条系统消息（`messages.system_event` 不为空）（走正常的 seq / `message.created`），
再给所有成员推 `conversation.renamed`。未读、@、通知、搜索都跳过 `system_event` 不为空的消息。前端加资料卡和群信息两个弹窗（`ui/Dialog.tsx`），点标题打开。

**Tech Stack:** Spring Boot + JdbcClient + Flyway；React + TanStack Query；Vitest；Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-group-names-and-profile-cards-design.md`

## Global Constraints

- 数据库只加新脚本（下一个是 `V17__message_system_event.sql`；V13–V15 已被通话分支占用，先 `ls` 并看通话分支确认），不改旧脚本。
- 不是成员一律 404，是成员但不合规 400/403（ADR-0010）；JdbcClient（ADR-0014）；不把消息内容写进日志（ADR-0011）。
- 改接口或事件，同一个提交里改 `docs/api/openapi.yaml` / `docs/events.md`；同步规则见 ADR-0015（系统消息也要能补拉）。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；文案 zh / en 都加；注释中文大白话。
- 复制要在打开的 `<dialog>` 里做（`lib/clipboard.ts`）；局域网 IP 不是安全上下文。
- 群名 1–64 个字（去首尾空格后），清空 = 恢复成成员名字连起来。
- 只在用户要求时提交到 main / 推送；子任务在工作树分支上本地提交。

## Review Focus

1. 系统消息不该增加未读数：后端 SELECT 的 unread / mention 计数，和前端收到 `message.created` 时本地加未读的地方都要跳过。
2. 断线期间别人改了名：重连补拉后标题和系统消息都对（系统消息走 seq；名字靠会话列表刷新或补拉）。
3. 有人改名时我正在打字：标题变了，输入框里的字不丢。
4. 停用的同事：资料卡写「已停用」，「发消息」不显示（开私聊会 409 `recipient_inactive`）。
5. 很长的名字 / 群名：资料卡、群信息、标题都不撑破（沿用 `.name-clip` / `.name-wrap`）。

---

### Task 1: 后端——小群改名和系统消息

**Files:**
- Create: `backend/src/main/resources/db/migration/V17__message_system_event.sql`（`messages.system_event jsonb`，普通消息为空；改名是 `{"type":"renamed","name":"项目组"}` / 清除时 `name` 为 null。和通话分支的 `call_info jsonb` 同一个思路，不和它冲突）
- Modify: `backend/src/main/java/app/chat/conversation/internal/`（Controller 新接口、Service、Repository 的消息插入 / 读取 / unread 和 mention 计数、DTO `Message.systemEvent`）
- Modify: `MessageService` 发 `MessageEvents.MessagePosted` 的地方：系统消息不发；`search/internal` 的搜索 SQL 跳过 `system_event` 不为空的消息
- Modify: `docs/api/openapi.yaml`、`docs/events.md`
- Test: `backend/src/test/java/app/chat/conversation/ChatFlowTests.java`

**Interfaces:**
- Produces: `PUT /api/chats/{conversationId}/name`，请求 `{ name: string | null }`，返回 Conversation（`name` 是新名字或 null）；
  400 `not_a_group`（私聊 / 频道）、400 `validation_failed`（超过 64 字）；非成员 404。
- `Message.systemEvent: { type: 'renamed', name: string | null } | null`；系统消息 `body` 为空字符串，`senderId` = 改名的人。
- 事件 `conversation.renamed`：收件人 = 会话所有成员，`data = { name: string | null }`。

- [ ] **Step 1: 写失败的测试**（`ChatFlowTests`，照已有的开小群写法）
  - `anyMemberCanRenameAGroupAndEveryoneSeesIt`：B 改名「项目组」→ 返回 `name`；A 的 socket 1 秒内收到 `conversation.renamed`（`data.name`）和 `message.created`（`data.systemEvent.type == 'renamed'`、`data.systemEvent.name == '项目组'`、`senderId == B`）。
  - `renameDoesNotCountAsUnread`：改名后 A 的 `unreadCount`、`mentionCount` 不变；搜索「项目组」搜不到这条系统消息。
  - `clearingTheNameFallsBackToMembers`：`name: "  "` 或 null → `name` 为 null，系统消息 `systemEvent.name` 为 null。
  - `sameNameDoesNothing`：再改成一样的名字 → 不新增消息、不推事件。
  - `onlyGroupsCanBeRenamed`：私聊 → 400 `not_a_group`；65 个字 → 400；不是成员 → 404。
- [ ] **Step 2: 跑测试确认失败** — `cd backend; ./gradlew test --tests '*ChatFlowTests*'`
- [ ] **Step 3: 实现**（见 Interfaces；系统消息和改名在同一个事务里，用已有的取下一个 seq 的方法）。
- [ ] **Step 4: 全部测试通过** — `./gradlew test`（含 `ModularityTests`）。
- [ ] **Step 5: 改 openapi 和 events.md。**

### Task 2: 前端——名字、系统消息、事件

**Files:**
- Modify: `frontend/src/api/types.ts`（`Message.systemEvent`；`RealtimeEvent` 加 `conversation.renamed`）
- Modify: `frontend/src/api/chats.ts`（`renameChat(id: string, name: string | null): Promise<Conversation>`）
- Modify: `frontend/src/chat/names.ts`（`conversationTitle`：`group` 有 `name` 就用它）
- Modify: `frontend/src/chat/realtime.ts`（`conversation.renamed` → `patchConversation` 改 `name`；`message.created` 是系统消息时不加本地未读）
- Modify: `frontend/src/chat/MessageList.tsx` / `MessageItem.tsx`（`systemEvent?.type === 'renamed'` 画成居中灰字一行，像「撤回了一条消息」那样，无操作菜单）
- Modify: `frontend/src/i18n/zh.ts`、`en.ts`
- Test: `frontend/src/chat/realtime.test.ts`、`frontend/src/chat/chats.test.tsx`

- [ ] **Step 1: 写失败的测试** — 有名字的小群标题是群名、清空后回到成员名字；收到 `conversation.renamed` 标题变；
  系统消息画成「王芳 把群名改成了 项目组」/「王芳 清除了群名」（en：`Wang Fang renamed the group to 项目组` / `Wang Fang cleared the group name`），没有回复 / 表情按钮；
  收到别人的系统消息未读数不变。
- [ ] **Step 2: 跑测试确认失败** — `cd frontend; npx vitest run src/chat/realtime.test.ts src/chat/chats.test.tsx`
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 检查** — `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全部通过。

### Task 3: 前端——资料卡和群信息

**Files:**
- Create: `frontend/src/chat/PersonCard.tsx`（资料卡弹窗）、`frontend/src/chat/GroupInfoDialog.tsx`（群信息弹窗）
- Modify: `frontend/src/chat/ConversationPage.tsx`（顶部头像 + 标题变成按钮：私聊开资料卡，小群开群信息，频道不变）
- Modify: `frontend/src/chat/MessageItem.tsx`（别人的头像和名字变成按钮，开资料卡）
- Modify: `frontend/src/i18n/zh.ts`、`en.ts`；`frontend/src/styles/chat.css`；`CHANGELOG.md`（「未发布 · 新增」）
- Test: `frontend/src/chat/profileCards.test.tsx`

**Interfaces:**
- Consumes: `renameChat`（Task 2）、`useOpenChat`（`api/chats.ts`）、`usePeopleMap` / `usePresence`、`ui/Dialog.tsx`、`lib/clipboard.ts`。
- Produces: `<PersonCard userId={string} open onClose />`、`<GroupInfoDialog conversation={Conversation} open onClose />`。

- [ ] **Step 1: 写失败的测试**
  - 私聊点标题 → 弹出资料卡：名字、邮箱、「在线」/「离线」；点「复制」调 clipboard 帮手；没有「发消息」（已经在和他的私聊里）。
  - 小群点标题 → 群信息：输入框是当前群名（没名字时为空，占位符是成员名字连起来）；改成「项目组」点保存 → `PUT /api/chats/c1/name {name:'项目组'}`；超过 64 字保存按钮禁用并提示。
  - 群信息里点成员 → 资料卡，点「发消息」→ `POST /api/chats {userIds:[id]}` 并跳到那个私聊；停用的成员显示「已停用」、没有「发消息」。
  - 消息旁别人的名字可点开资料卡；自己的不是按钮。
  - Esc 关弹窗，焦点回到点开它的按钮。
- [ ] **Step 2: 跑测试确认失败** — `npx vitest run src/chat/profileCards.test.tsx`
- [ ] **Step 3: 实现** — 文案（zh / en）：资料 / Profile，发消息 / Message，复制 / Copy，已复制 / Copied，已停用 / Deactivated，
  群信息 / Group info，群名 / Group name，保存 / Save，成员（{{count}}）/ Members ({{count}})，群名最多 64 个字 / Up to 64 characters，改名失败 / Couldn't rename。
  CHANGELOG：「小群可以改名：点顶部的群名打开群信息，任何成员都能改。点私聊的标题、群成员或消息旁的名字，能看对方的资料并直接发消息。」
- [ ] **Step 4: 检查** — `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全部通过。

### Task 4: e2e

**Files:**
- Create: `frontend/e2e/group-info.spec.ts`

- [ ] **Step 1: 写测试** — 三个 `newEmployee`（A、B、C），A 用「新聊天」建 A+B+C 小群并发一条消息；
  B 打开小群、点标题、改名「项目组」保存；A 的页面标题和左栏变成「项目组」，聊天里出现系统消息；
  A 点标题 → 群信息里点 C → 资料卡「发消息」→ 进入和 C 的私聊，点私聊标题能看到 C 的邮箱。
- [ ] **Step 2: 跑** — 清 Redis 限流，重启 bootRun（有新 Flyway 脚本），`npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e` 全部通过。
