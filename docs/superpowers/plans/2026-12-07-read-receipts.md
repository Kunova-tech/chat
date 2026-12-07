# 已读回执 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 私聊里我发的消息显示「已读」/「已发送」，小群显示「已读 3/5」能点开看是谁，频道不显示；每个人可以关（关了互相看不到）。

**Architecture:** 读到哪已经有（`conversation_members.last_read_seq`）。后端加一个开关列（identity 模块）、一个查别人读到哪的接口和一个推送事件（conversation 模块，经 `UserDirectory` 问开关）；
前端按会话存「别人读到哪」，在我发的最新几条消息下面画一行小字。

**Tech Stack:** Spring Boot + JdbcClient + Flyway + Spring Modulith；React + TanStack Query；Vitest；Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-read-receipts-design.md`

## Global Constraints

- 新脚本 `V26__read_receipts.sql`（动手前 `git ls-tree origin/main backend/src/main/resources/db/migration/` 确认最大是 V25），不改旧脚本。
- `users.share_read_receipts boolean NOT NULL DEFAULT true`。
- 只对 `dm`、`group`；频道没有回执（接口返回空列表，不推事件）。
- 互相的：我关了 → 别人看不到我读没读，我也看不到别人的；别人关了 → 我看不到他（他不算进分子，也不算进分母）。
- 事件 `read.receipt` 只在读的位置**往前**走时发（`markRead` 真的变大了）；标为未读（往回退）不发；发消息时发送人自己读到自己那条不发。
- 模块边界：conversation 只经 identity 根包的 `UserDirectory` 问开关，不碰 identity 的 internal（`ModularityTests`）。非成员 404（ADR-0010）；不把消息内容写进日志。
- 改接口 / 事件同提交改 `docs/api/openapi.yaml`、`docs/events.md`；CHANGELOG「未发布」记一条（Task 2 写）。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；zh / en 文案都加；注释中文大白话；键盘可用、读屏有名字。
- e2e 用单独的库和端口（`chat_pins`、后端 8082、Vite 5174、`E2E_BASE_URL`），跑前清限流。

## Review Focus

1. 关了回执的人：他自己打开会话时接口返回空、收不到事件；别人那边他不算进「已读 3/5」的分母；他打开开关后下次进会话能看到。
2. 群里有人被移出 / 账号停用：不算进分母（只算现在的成员、在职的）。
3. 消息很多、读到的位置在已加载范围之外：「已读」照样画在我发的、seq ≤ 对方读到位置的最新一条上（只看已加载的消息，找不到就不画）。
4. 断线重连后补拉（`resync`）把回执也重新拉一次，不会一直显示旧的「已发送」。
5. 我在一个会话里连发 5 条：只在一条上显示（私聊：对方读到的我最新那条「已读」，加上我最新那条没读到时「已发送」；群：只在我最新那条上「已读 n/m」）。

---

### Task 1: 后端——开关、查别人读到哪、推送事件

**Files:**
- Create: `backend/src/main/resources/db/migration/V26__read_receipts.sql`
- Modify: identity：`UserDirectory.java`（加方法）及其实现、`internal/Dtos.java`（`Me` 加 `shareReadReceipts`，`UpdateMeRequest` 可选 `shareReadReceipts`）、`MeController` / `AccountService`（PATCH 能改）
- Modify: conversation：`internal/ConversationController.java`、`ConversationService.java`（`markRead` 推事件）、`ConversationRepository.java`（查成员读到哪）
- Modify: `docs/api/openapi.yaml`、`docs/events.md`
- Test: `backend/src/test/java/app/chat/conversation/ReadReceiptsTests.java`（和开关的 identity 测试放一起或在现有 Me 测试里加）

**Interfaces（后面任务用）:**
- `UserDirectory.sharingReadReceipts(Collection<UUID> userIds): Set<UUID>` —— 这些人里开着回执的。
- `GET /api/me` 多 `shareReadReceipts: boolean`；`PATCH /api/me` 接受可选 `shareReadReceipts`（不传不改；和现有 locale / theme 一起）。
- `GET /api/conversations/{id}/reads` → `{ reads: [{ userId, lastReadSeq }] }`：非成员 404；频道、或我关了回执 → `{ reads: [] }`；
  否则列除我以外、现在的成员里、在职且开着回执的人。
- 事件 `read.receipt`，`conversationId` 是会话，data `{ userId, lastReadSeq }`：`POST /read` 让 `last_read_seq` 变大时，
  如果会话是 dm / group 且读的人开着回执，推给这个会话里**其他**开着回执的成员。

- [ ] **Step 1: 写失败的测试**：私聊 B 读到 seq 后 A 的 `/reads` 有 B；B 关了回执 → A 的列表里没有 B、B 自己的 `/reads` 为空、B 读了不推；
  A 关了 → A 收不到 B 的事件；频道返回空、不推；群三人：只推给其他两人；标为未读不推；发消息不推；非成员 404；`PATCH /api/me` 改开关、`GET /api/me` 返回。
- [ ] **Step 2–4:** 失败 → 实现 → `cd backend; ./gradlew test` 全过（含 `ModularityTests`）；改 openapi、events.md；本地提交。

### Task 2: 前端——已读 / 已发送、群里的人数和名单、隐私开关

**Files:**
- Create: `frontend/src/chat/readReceipts.ts`（查询 + 合并事件）、`frontend/src/chat/ReadByDialog.tsx`
- Modify: `api/types.ts`、`api/conversations.ts`（`useReads`）、`api/account.ts`（`shareReadReceipts`）、`chat/realtime.ts`（`read.receipt`、resync 时失效）、
  `chat/MessageList.tsx` / `MessageItem.tsx`（算出画在哪条、画一行小字）、`profile/ProfilePage.tsx`（「隐私」：「发送已读回执」开关和一句说明）、`i18n/zh.ts`、`en.ts`、`styles/chat.css`、`CHANGELOG.md`
- Test: `frontend/src/chat/readReceipts.test.tsx`

**Interfaces:**
- Consumes Task 1 的接口和事件。
- `readReceiptsFor(messages, myId, reads, memberCount)` 一类纯函数算出 `{ messageId, kind: 'read' | 'sent' | 'group', readers, total }[]`，单元测试直接测它。

- [ ] **Step 1: 写失败的测试**：私聊——对方读到我第 2 条（我发了 3 条）→ 第 2 条下「已读」、第 3 条下「已发送」；都读了 → 只有第 3 条「已读」；
  对方的消息在我最后一条之后（他回了）不影响；群——「已读 2/3」只在我最新一条，全读了「全部已读」，点开弹窗分「已读」「未读」两列名字，Esc 关、焦点回来；
  频道不画；`/reads` 为空（我或对方关了）→ 什么都不画；收到 `read.receipt` 后几乎立刻变；开关在个人资料页能切换并调 `PATCH /api/me`；中英文案。
- [ ] **Step 2–4:** 失败 → 实现 → `cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全过；
  CHANGELOG「未发布」：「私聊里自己发的消息下面显示「已读」或「已发送」；小群显示「已读 2/3」，点开能看谁读了。频道不显示。个人资料里可以关掉「发送已读回执」，关了以后别人看不到你读没读，你也看不到别人的。」本地提交。

### Task 3: e2e

**Files:** Create `frontend/e2e/read-receipts.spec.ts`

- [ ] **Step 1:** A、B 私聊：A 发一条，看到「已发送」；B 打开，A 几秒内看到「已读」。B 在个人资料里关掉回执，A 再发一条，B 打开，A 那条一直是「已发送」（等 3 秒）。
  A、B、C 小群：A 发一条，B 打开 → A 看到「已读 1/2」，点开看到 B 在「已读」、C 在「未读」。
- [ ] **Step 2:** `E2E_BASE_URL=http://localhost:5174` 单独跑 2–3 次，再全部跑一次（跑前清限流）。
