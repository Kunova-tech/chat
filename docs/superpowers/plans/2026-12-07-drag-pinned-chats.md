# 拖动调整置顶聊天顺序 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 「置顶」里的聊天和频道可以拖动排序，从「最近」拖进来就是置顶，拖出去就是取消置顶；顺序存在服务器、各设备同步。

**Architecture:** `conversation_members` 加一列 `pin_position`（小数，小的在上）。`PUT /pin` 多一个可选的 `afterId`，
服务器在同一个视图（同一个 `team_id`，聊天是 null）里取 `afterId` 和它下一个的中间值，只改这一行，照旧推 `conversation.updated`。
前端按 `pinPosition` 排，用 `@dnd-kit` 拖动，先改本地缓存再发请求，失败退回。

**Tech Stack:** Spring Boot + JdbcClient + Flyway；React + TanStack Query + `@dnd-kit/core` / `@dnd-kit/sortable`；Vitest；Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-drag-pinned-chats-design.md`

## Global Constraints

- 数据库只加新脚本 `V10__pin_position.sql`，不改旧脚本（CLAUDE.md）。
- 不是成员一律 404，是成员但不合规 400/403（ADR-0010）；数据访问用 JdbcClient（ADR-0014）。
- 同一个提交里改 `docs/api/openapi.yaml` 和 `docs/events.md`；CHANGELOG「未发布」记一条。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；文案 `i18n/zh.ts` 和 `en.ts` 都加；注释中文大白话。
- 「最近」和团队的「频道」分组照旧按原规则排，不能拖内部顺序。
- 只在用户要求时提交。

## Review Focus

1. 两台设备同时开着：一台拖动，另一台的「置顶」顺序马上跟着变，不闪回旧顺序。
2. 拖动请求失败（断网、409/400）：列表退回原来的顺序，并有提示，不留在一个服务器不认的顺序上。
3. 同一个位置反复拖（中间值越来越小）几十次后顺序仍然正确（重新编号）。
4. 手机上长按：只想打开菜单时不会误拖，想拖时不会弹出系统菜单。
5. 聊天的置顶和团队频道的置顶各排各的：在聊天里拖不影响任何团队里的顺序。

---

### Task 1: 后端——置顶位置

**Files:**
- Create: `backend/src/main/resources/db/migration/V10__pin_position.sql`
- Modify: `backend/src/main/java/app/chat/conversation/internal/ConversationRepository.java`（SELECT、`ConversationRow`、`setPinned`）
- Modify: `.../ConversationDtos.java`（`PinRequest`、`Conversation`）、`.../ConversationService.java`（`pin`）、`.../ConversationController.java`
- Modify: `docs/api/openapi.yaml`（`/pin` 请求体、`Conversation.pinPosition`、400 码）、`docs/events.md`（`conversation.updated` 触发条件加「调整置顶顺序」）
- Test: `backend/src/test/java/app/chat/conversation/InteractionFlowTests.java`

**Interfaces:**
- Produces: `PUT /api/conversations/{id}/pin` 请求体 `{ pinned: boolean, afterId?: uuid | null }`；
  `Conversation.pinPosition: number | null`（没置顶是 null）；400 `invalid_pin_position`（`afterId` 不是我在同一视图里置顶的会话，或等于自己）。

- [ ] **Step 1: 写失败的测试**（`InteractionFlowTests`，用已有的 `team()` 和客户端工具）
  - `pinnedOrderIsMineAndFollowsAfterId`：成员置顶 A、B、C（各不带 `afterId`）→ 顺序按 `pinPosition` 升序是 C、B、A；
    再 `PUT B {pinned:true, afterId:A}` → 顺序 C、A、B；`PUT B {pinned:true}` → B 到最上面；另一位成员看到的 `pinPosition` 都是 null。
  - `unpinClearsPosition`：取消置顶后 `pinPosition` 为 null。
  - `afterIdMustBeMyPinInTheSameView`：`afterId` 是没置顶的会话、别的团队的频道、或自己 → 400 `invalid_pin_position`；不是成员的会话 → 404。
  - `movingSyncsToMyOtherDevices`：另一台设备在 1 秒内收到 `conversation.updated`，`data.pinPosition` 是新值。
  - `manyMovesStillKeepOrder`：在 A、B 之间反复插入 60 次（每次把最后一个移到 A 后面），最后顺序和预期一致（触发重新编号）。
- [ ] **Step 2: 跑测试确认失败** — `cd backend; ./gradlew test --tests '*InteractionFlowTests*'`，预期上面几个 FAIL。
- [ ] **Step 3: 迁移** — `ALTER TABLE conversation_members ADD COLUMN pin_position double precision;`
  已置顶的行按「每个人、每个视图（`conversations.team_id`）里 `last_message_at` 从新到旧」用 `row_number()` 填 1..n。
- [ ] **Step 4: 实现** — SELECT 加 `m.pin_position`；`ConversationRow` / `Conversation` 加 `Double pinPosition`；
  `PinRequest(@NotNull Boolean pinned, UUID afterId)`；`ConversationService.pin(UUID conversationId, UUID userId, boolean pinned, UUID afterId)`：
  - 取消置顶：`pinned=false, pin_position=null`。
  - 置顶不带 `afterId`：位置 = 同视图里我置顶的最小值 − 1（没有就 1）。
  - 带 `afterId`：位置 = (pos(afterId) + 同视图里比它大的最小位置) / 2；后面没有就 pos(afterId) + 1。
  - 两个相邻位置差小于 `1e-9` 时，先把这个人在这个视图里的置顶按当前顺序重编为 1..n，再算；重编时对每个变了位置的会话也推 `conversation.updated`。
  - 「有没有变」= `pinned` 或 `pin_position` 变了，变了才推事件（和现在一样）。
- [ ] **Step 5: 跑测试确认通过** — 同上命令，然后 `./gradlew test` 全部通过（`ModularityTests` 也过）。
- [ ] **Step 6: 改 openapi 和 events.md**（见 Files）。

### Task 2: 前端——数据和排序

**Files:**
- Modify: `frontend/src/api/types.ts`（`Conversation.pinPosition: number | null`）
- Modify: `frontend/src/api/conversations.ts`（`pinConversation`）
- Create: `frontend/src/chat/pinnedOrder.ts`
- Test: `frontend/src/chat/pinnedOrder.test.ts`

**Interfaces:**
- Consumes: Task 1 的接口。
- Produces:
  - `pinConversation(conversationId: string, pinned: boolean, afterId?: string | null): Promise<Conversation>`
  - `byPinPosition(a: Conversation, b: Conversation): number`（升序，null 放最后）
  - `useMovePinned(teamId: string | null)`：返回 `(conversationId: string, afterId: string | null) => void`，
    先在 `listKeyOf(teamId)` 缓存里把它挪到 `afterId` 后面（本地算一个临时位置），再调接口、用返回值 `upsertConversation`；失败恢复原缓存并调 `onError` 提示。
  - `useUnpin(teamId: string | null)`：同样的先改后发、失败退回。

- [ ] **Step 1: 写失败的测试** — `byPinPosition` 排序（含 null）；`useMovePinned` 成功时缓存顺序立刻变、请求体是 `{pinned:true, afterId}`；
  请求返回 500 时缓存恢复原样；`useUnpin` 同理。（fetch mock 用法照 `chat/chats.test.tsx`。）
- [ ] **Step 2: 跑测试确认失败** — `cd frontend; npx vitest run src/chat/pinnedOrder.test.ts`
- [ ] **Step 3: 实现**（见 Interfaces）。`ConversationPage.tsx` 里的图钉按钮继续调 `pinConversation(c.id, !c.pinned)`（不带 `afterId` = 放最上面）。
- [ ] **Step 4: 跑测试确认通过**，`npx tsc -b --noEmit` 通过。

### Task 3: 前端——拖动和右键菜单

**Files:**
- Modify: `frontend/package.json`（加 `@dnd-kit/core`、`@dnd-kit/sortable`、`@dnd-kit/utilities`）
- Modify: `frontend/src/chat/ConversationList.tsx`（`PinnedSection` 和「最近」用 `byPinPosition` / 拖动）
- Create: `frontend/src/chat/ConvoMenu.tsx`（右键菜单）
- Modify: `frontend/src/i18n/zh.ts`、`en.ts`；`frontend/src/styles/chat.css`
- Modify: `CHANGELOG.md`（「未发布 · 新增」）
- Test: `frontend/src/chat/pinnedDrag.test.tsx`

**Interfaces:**
- Consumes: `byPinPosition`、`useMovePinned`、`useUnpin`（Task 2）。

- [ ] **Step 1: 写失败的测试**
  - 置顶分组按 `pinPosition` 显示，「最近」仍按时间。
  - 右键置顶里的第二项 → 菜单有「上移 / 下移 / 取消置顶」；点「上移」发 `{pinned:true, afterId:null}`；第一项的「上移」、最后一项的「下移」是禁用的。
  - 右键「最近」里的一项 → 菜单有「置顶」，点了发 `{pinned:true}`。
  - 键盘：在置顶项上按空格拿起、↑、空格放下 → 发对应的 `afterId`（dnd-kit 的 KeyboardSensor）。
  - 菜单 Esc 关闭、焦点回到原来那一项。
- [ ] **Step 2: 跑测试确认失败** — `npx vitest run src/chat/pinnedDrag.test.tsx`
- [ ] **Step 3: 实现**
  - 一个 `DndContext` 包住置顶和「最近」两组：置顶是 `SortableContext`（竖排），「最近」的项可拖但组内不换位；
    放进置顶 = `useMovePinned(id, 放下位置上面那个的 id 或 null)`；置顶项放到「最近」= `useUnpin`。
  - Sensors：`PointerSensor`（移动 5px 才开始拖，免得点一下变拖动）、`TouchSensor`（长按 300ms、容差 5px）、`KeyboardSensor`（`sortableKeyboardCoordinates`）；
    读屏提示文案用中英 i18n（`chat.pinDrag.*`）。拖动时 NavLink 不跳转。
  - `ConvoMenu`：`onContextMenu` 打开（手机上长按不拖时浏览器也会发 contextmenu），`role="menu"`，方向键移动、Esc 关；开始拖动时关掉菜单。
  - 文案（zh / en）：上移 / Move up，下移 / Move down，取消置顶 / Unpin，置顶 / Pin，拖动失败「没保存上，顺序已恢复」/ "Couldn't save; order restored"。
  - 拖动中的样式：被拖的项半透明，放下位置有一条细线。
  - CHANGELOG：「置顶的聊天和频道可以拖动排序；从「最近」拖进「置顶」就是置顶，拖出去就是取消置顶。右键也能上移、下移。」
- [ ] **Step 4: 跑检查** — `cd frontend; npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全部通过。

### Task 4: e2e

**Files:**
- Create: `frontend/e2e/pinned-order.spec.ts`

- [ ] **Step 1: 写测试** — 两个 `newEmployee` 和自己开两个私聊（`startChatThroughUi`），都用图钉置顶；
  在置顶里把下面那个拖到上面（Playwright `dragTo`，或鼠标 down / move / up 分步）；刷新页面后顺序还在；
  再把一个拖到「最近」，它不再出现在「置顶」里。
- [ ] **Step 2: 跑** — 先清 Redis 限流，`cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npm run e2e`，全部通过（需要 Docker 和 bootRun，改了 Flyway 要重启后端）。
