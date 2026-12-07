# 消息操作和表情回应改成 Teams 那样 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 鼠标移到消息上是常用表情 + 「⋯」文字菜单（回复、复制、转发、置顶、标为未读、编辑、撤回），手机长按同样；表情回应像 Teams；新增标为未读、转发、置顶消息。

**Architecture:** 后端加三块（标为未读、转发、置顶消息，`V25` 一个脚本），前端把消息工具栏拆成 `MessageActions`（快速表情、更多菜单、手机底部面板），加转发弹窗和置顶横幅。

**Tech Stack:** Spring Boot + JdbcClient + Flyway；React + TanStack Query；Vitest；Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-teams-message-actions-design.md`

## Global Constraints

- 新脚本 `V25__message_pins_and_forward.sql`（动手前 `git ls-tree origin/main` 确认最大版本号），不改旧脚本。
- 非成员 404；成员但没权限 403（ADR-0010）；JdbcClient；不把消息内容写进日志（ADR-0011）。
- 常用表情固定为 👍 ❤️ 😆 😮 😢 😡（一处常量）。置顶上限 3 条，转发目标上限 10 个。
- 系统消息（置顶 / 取消置顶）沿用 `system_event`：不算未读、不发通知、搜不到、只读。
- 复制用 `lib/clipboard.ts`（局域网 IP 没有 `navigator.clipboard`）。
- 改接口 / 事件同提交改 openapi、events.md；CHANGELOG「未发布」记一条。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；zh / en 文案都加；注释中文大白话；键盘可用、读屏有名字。
- 子任务只在工作树分支本地提交；e2e 用单独的库和端口（`chat_pins`、后端 8082、Vite 5174、`E2E_BASE_URL`）。

## Review Focus

1. 转发的权限：转发到公告模式频道（非负责人）、不是成员的会话、别人的私聊 → 后端拒绝；源消息我必须能看见（不能转发看不到的消息 id）。
2. 转发带附件：撤回原消息后，转发出去的附件还能下载；撤回转发的消息也不删原消息的文件。
3. 标为未读之后：别的设备的未读数同步；再打开会话照常变已读；不能把读到的位置往前推（只能往回退）。
4. 置顶的消息被撤回、会话里的人被移出、置顶第 4 条时的行为；横幅点了能跳到消息（消息不在已加载范围也要能跳）。
5. 手机长按不和滚动、文字选择冲突；电脑上工具栏不盖住消息内容、窄屏不溢出。

---

### Task 1: 后端——标为未读、转发、置顶消息

**Files:**
- Create: `backend/src/main/resources/db/migration/V25__message_pins_and_forward.sql`
- Modify: `backend/src/main/java/app/chat/conversation/internal/`（Controller、MessageService、Repository、DTO）、`app/chat/conversation/MessageAttachments.java`（加复制方法）、
  file 模块的实现（复制文件和缩略图）
- Modify: `docs/api/openapi.yaml`、`docs/events.md`
- Test: `backend/src/test/java/app/chat/conversation/MessageActionsTests.java`

**Interfaces（后面任务用）:**
- `POST /api/conversations/{id}/unread` `{ messageId }` → 204；`last_read_seq = seq - 1`（只往回退，已经更早就不动）；推 `read.updated` 给我的设备（和现在已读的事件同格式）。
- `POST /api/messages/{id}/forward` `{ conversationIds: string[] }`（1–10 个）→ `{ messages: Message[] }`；Message 加 `forwardedFrom: { senderId, conversationId } | null`。
  不能转发：系统消息、通话记录、撤回的 → 400 `cannot_forward`；目标不能发（不是成员 404、公告模式 403 `announcement_only`）→ 整个请求失败，不发一半。
- `PUT /api/messages/{id}/pin`、`DELETE /api/messages/{id}/pin` → 204；超过 3 条 409 `too_many_pins`；公告模式频道非负责人 403。
  Conversation 加 `pinnedMessages: { messageId, senderId, excerpt, createdAt, pinnedBy }[]`（最多 3 条，最新置顶的在前）。
  事件 `conversation.pins` `{ pinnedMessages }`；系统消息 `message_pinned {messageId}` / `message_unpinned {messageId}`；撤回自动取消置顶（不写系统消息，推 `conversation.pins`）。

- [ ] **Step 1: 写失败的测试**（标为未读：未读数变化、只能往回退、事件；转发：多个目标、附件复制后撤回原消息仍能下载、各种拒绝情况不发一半；置顶：上限、权限、撤回自动取消、系统消息、事件、GET 带 pinnedMessages）。
- [ ] **Step 2–4:** 失败 → 实现 → `./gradlew test` 全过（含 `ModularityTests`）；改 openapi、events.md。

### Task 2: 前端——快速表情、更多菜单、表情标签、复制

**Files:**
- Create: `frontend/src/chat/MessageActions.tsx`（电脑上的工具栏 + 菜单、手机上的底部面板）
- Modify: `MessageItem.tsx`（用 MessageActions；表情标签显示「谁点的」）、`styles/chat.css`、`styles/mobile.css`、`i18n/zh.ts`、`en.ts`
- Test: `frontend/src/chat/messageActions.test.tsx`

- [ ] **Step 1: 写失败的测试** — 移上去 / 聚焦出现 6 个表情和「⋯」；点 👍 调 toggleReaction；菜单项按情况出现（别人的消息没有编辑 / 撤回、只有附件没有复制、不能回复时没有回复）；
  复制走 `lib/clipboard.ts` 并提示「已复制」；手机宽度下长按（400ms、移动超过 10px 取消）弹出底部面板；表情标签的提示列出名字、超过 10 个写「等 N 人」；Esc 关闭、焦点回到消息。
  转发、置顶、标为未读这三项在本任务先不出现（Task 3 接上）。
- [ ] **Step 2–4:** 失败 → 实现 → `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全过。

### Task 3: 前端——标为未读、转发、置顶横幅

**Files:**
- Create: `frontend/src/chat/ForwardDialog.tsx`、`frontend/src/chat/PinnedBanner.tsx`
- Modify: `api/types.ts`、`api/conversations.ts`（三个接口）、`chat/realtime.ts`（`conversation.pins`）、`MessageActions.tsx`（三个菜单项）、`MessageItem.tsx`（「转发自 某某」、新系统消息文案）、
  `ConversationPage.tsx`（横幅）、`i18n`、样式、`CHANGELOG.md`
- Test: `frontend/src/chat/forwardPins.test.tsx`

- [ ] **Step 1: 写失败的测试** — 标为未读后左栏出现未读、离开再进会变已读；转发弹窗列出能发的会话（公告模式非负责人的频道不列）、可搜索、多选、确认后请求正确、成功提示；
  「转发自 某某」显示；置顶后横幅出现、点击跳到消息、收到 `conversation.pins` 更新、满 3 条时菜单提示；两种系统消息文案（中英）。
- [ ] **Step 2–4:** 失败 → 实现 → 四项检查全过。CHANGELOG：「鼠标移到消息上可以直接点常用表情，其他操作在「⋯」里（回复、复制、转发、置顶、标为未读、编辑、撤回），手机长按消息也一样。表情回应能看到是谁点的。」

### Task 4: e2e

**Files:** Create `frontend/e2e/message-actions.spec.ts`

- [ ] **Step 1:** A、B 私聊：A 移到 B 的消息上点 👍，B 看到 👍 1；A 用「⋯ → 转发」转到和 C 的聊天，C 看到「转发自 B」；A 置顶一条消息，B 看到横幅、点横幅跳到消息；B 标为未读，左栏出现未读。
- [ ] **Step 2:** `E2E_BASE_URL=http://localhost:5174` 跑，单独 2–3 次，再全部。
