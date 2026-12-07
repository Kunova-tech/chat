# 在线状态加「离开」 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在线状态分在线（绿）、离开（黄）、不在线（灰）；3 分钟没动变黄，一动变回绿；桌面版看整台电脑。

**Architecture:** 页面判断「我在不在用」（桌面版问外壳系统空闲时间，否则听页面事件和前台状态），状态变了经 WebSocket 告诉服务器；
服务器按连接记 away，汇总成每个人的状态，变了推 `presence.changed`（加 `status`）。不存库。

**Tech Stack:** Spring Boot（STOMP）；React + TanStack Query；Electron（powerMonitor）；Vitest；node:test（desktop）；Playwright。

**Spec:** `docs/superpowers/specs/2026-12-07-away-status-design.md`

## Global Constraints

- 3 分钟 = `AWAY_AFTER_MS = 3 * 60_000`（前端常量，一处定义）。
- `presence.changed` 和 `/api/presence` 保持向后兼容：旧页面只认 `online` 布尔，不能坏。
- 改了 `desktop/src/preload.ts` 要同步改 `frontend/src/desktop/bridge.ts`（CLAUDE.md）；旧外壳没有新接口时退回网页规则。
- 不加数据库脚本。改接口 / 事件同提交改 openapi、events.md；CHANGELOG 记一条。
- 前端：不写分号、单引号、一行 120–130 字；不跑 prettier；zh / en；注释中文大白话。状态不只靠颜色（文字 / aria）。
- 子任务只在工作树分支本地提交；e2e 用单独的库和端口（后端 8082、Vite 5174、`E2E_BASE_URL`）。

## Review Focus

1. 一个人开两个窗口：一个在用、一个闲着 → 同事看到在线；都闲着 → 离开；关掉一个不影响另一个的状态。
2. 断线重连后服务器丢了 away 状态：重连后页面要再报一次当前状态，不能一直显示在线。
3. 页面不在前台但桌面版外壳报告系统在用（用户在 Excel 里）→ 在线，不是离开。
4. 电脑睡眠 / 锁屏 → 离开；唤醒后一动就在线。
5. 很多同事同时变化时不刷屏：状态没变不推；每个连接短时间内来回切换不连推（前端只在状态真变化时发）。

---

### Task 1: 后端——按连接记 away，汇总状态

**Files:**
- Modify: `backend/src/main/java/app/chat/realtime/internal/PresenceTracker.java`、`PresenceController.java`、`WebSocketConfig.java`（加 `/app` 前缀和 `@MessageMapping("/presence")`，或等价的按连接上报方式）、`app/chat/realtime/Presence.java`（如对外接口要加状态）
- Modify: `docs/api/openapi.yaml`、`docs/events.md`
- Test: realtime 的测试（找已有的 presence 测试，如 `InteractionFlowTests` 或 realtime 包下的测试；用 `StompTestClient`）

**Interfaces:**
- Produces: 客户端发 STOMP `SEND /app/presence` `{ "away": boolean }`（按当前连接记）；
  `presence.changed` 的 data `{ userId, online: boolean, status: 'online' | 'away' | 'offline' }`（`online` = status 不是 offline）；
  `GET /api/presence` 保持返回在线（含离开）的人的 id 列表，另加 `GET /api/presence/status` 返回 `{ [userId]: 'online' | 'away' }`（或在实现时选一个兼容方案并写进 openapi）。

- [ ] **Step 1: 写失败的测试** — 一个连接报 away → 同事收到 `status: 'away'`；再报 false → `online`；两个连接一个 away 一个在用 → online，两个都 away → away；
  away 的连接断开、剩下一个在用 → online；最后一个断开 → offline；状态没变不推；`/api/presence/status` 返回正确。
- [ ] **Step 2–4:** 失败 → 实现 → `./gradlew test` 全部通过（含 `ModularityTests`）；改 openapi、events.md。

### Task 2: 桌面外壳——系统空闲时间

**Files:**
- Modify: `desktop/src/main.ts`（`ipcMain.handle('idle:get', …)` 返回 `powerMonitor.getSystemIdleTime()` 和是否锁屏 / 睡眠；只给本应用页面，照 `isFromApp` 的写法）、`desktop/src/preload.ts`（`getIdle(): Promise<{ idleSeconds: number; locked: boolean }>`）
- Modify: `frontend/src/desktop/bridge.ts`（类型和「有没有这个接口」的判断）
- Test: `desktop/src/*.test.ts`（照已有 node:test 写法，测锁屏 / 睡眠状态跟踪的纯函数）

- [ ] **Step 1–4:** 失败的测试 → 实现 → `cd desktop; npm test` 通过 → `cd frontend; npx tsc -b --noEmit` 通过。版本号不在这里改（发版另说）。

### Task 3: 前端——判断空闲、上报、显示

**Files:**
- Create: `frontend/src/lib/activity.ts`（`AWAY_AFTER_MS`；`watchActivity(onChange: (away: boolean) => void, deps?)`：桌面接口在就每 30 秒问一次空闲时间，否则听 pointerdown / keydown / touchstart / visibilitychange；返回清理函数）
- Modify: `frontend/src/chat/useRealtime.ts`（连上 / 重连后发当前状态，变了再发）、`frontend/src/api/conversations.ts`（`usePresence` 改成按人给状态，或加 `usePresenceStatus`；旧 `Set` 用法要么迁完要么保留兼容）、
  `frontend/src/chat/realtime.ts`（处理新的 `status`）
- Modify: 显示在线点的地方（`ConversationList.tsx`、`ConversationPage.tsx`、`PersonCard.tsx`、`GroupInfoDialog.tsx`、手机版），`styles/`（`.presence-dot.is-away` 黄色），`i18n/zh.ts`、`en.ts`（离开 / Away），`CHANGELOG.md`
- Test: `frontend/src/lib/activity.test.ts`、`frontend/src/chat/realtime.test.ts`、显示相关测试

- [ ] **Step 1: 写失败的测试** — 假时钟：3 分钟没操作 → away，一操作 → 不 away；页面隐藏立刻 away（网页规则），桌面接口在时页面隐藏但系统空闲 10 秒 → 不 away、锁屏 → away；
  重连后会再发一次；收到 `status: 'away'` 显示黄点和「离开」。
- [ ] **Step 2–4:** 失败 → 实现 → `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全部通过。
  CHANGELOG：「在线状态多了「离开」（黄色）：3 分钟没动就变黄，一动马上变回绿色。桌面版看整台电脑有没有人在用（要更新到新版桌面版）。」

### Task 4: e2e

**Files:** Create `frontend/e2e/away-status.spec.ts`

- [ ] **Step 1:** A、B 两个新人开私聊；在 A 的页面里用 Playwright 的假时钟（`page.clock`）快进 3 分钟（或触发 visibilitychange 为 hidden）→ B 看到 A 的黄点和「离开」；A 一动鼠标 → B 看到在线。
- [ ] **Step 2:** `E2E_BASE_URL=http://localhost:5174` 跑，单独 2–3 次，再全部。
