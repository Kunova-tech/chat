# 长名字的布局：实施计划（计划 C / 3）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 真名最长 80 字（如 `HONG MING SOON BIN ABDUL RAHMAN`），聊天界面各处都放得下：一行的地方省略号加悬停全名，列表和资料页完整换行，头像缩写取第一个和最后一个单词。

**Architecture:** 只改前端。一个共用的 CSS 类 `.name-clip`（一行省略号）加上每处的 `title`；需要完整显示的地方用 `.name-wrap`（`overflow-wrap: anywhere`）。最后用一条 e2e 在手机和桌面版最小宽度下量页面有没有被撑破。

**Tech Stack:** 同计划 A。

**Spec:** `docs/superpowers/specs/2026-12-05-company-approval-signup-design.md`（「长名字」一节）

**依赖:** 计划 A 做完（真名加长到 80 字；e2e 的 `newEmployee`）。计划 B 做没做都行；如果 B 已做，Task 3 的 e2e 也顺便看头像。

## Global Constraints

- 计划 A 的 Global Constraints 全部适用。
- 一行省略号 + `title` 全名的地方：侧栏的私聊和小群、频道头部的名字、消息上方的发送人、@ 提示列表、表情的「谁点了」、搜索结果的发送人、顶部搜索框下拉、团队栏底部的「我」。
- 完整显示、可以换行：成员页、管理后台、个人资料、平台后台。
- 规格里的「正在输入」和「个人卡片」现在没有，这次不做。
- 系统通知的标题由 Windows / 浏览器自己截断，不处理。
- 检查宽度：手机 375×812；桌面版最小窗口 720×480（`desktop/src/main.ts` 的 `minWidth`/`minHeight`）。

## Review Focus

1. **一个没有空格的长串**（比如 80 个字母连在一起，或很长的邮箱）：在完整显示的地方也要换行（`overflow-wrap: anywhere`），不撑出横向滚动条。（Task 3 的 e2e 用这样一个名字）
2. **小群名字是几个长名字拼起来**：侧栏和头部一行省略号，按钮（铃铛、成员）不被挤走。（Task 3 的 e2e 断言头部按钮可点）
3. **中文长名字**（比如 20 个汉字）：缩写仍取最后一个字；省略号照样生效。（Task 1 单测、Task 3 e2e 第二个人用中文长名）
4. **读屏软件**：省略号只是视觉，完整名字仍在文本里（不用 JS 截断字符串），`title` 不替代可见文字。（Task 2 的单测断言 DOM 文本是全名）
5. **flex 子元素没有 `min-width: 0`** 导致省略号不生效、反而撑开：每个用 `.name-clip` 的 flex 父级检查。（Task 3 的 e2e 量 `scrollWidth`）

---

### Task 1: 头像缩写取第一个和最后一个单词

**Files:**
- Modify: `frontend/src/lib/format.ts:17-23`
- Test: `frontend/src/lib/format.test.ts`

**Interfaces:**
- Produces: `initials(name)`：有汉字 → 最后一个字（不变）；拉丁字母多个单词 → 第一个和最后一个单词的首字母大写；一个单词 → 首字母（不变）。`teamInitials` 跟着变（团队名同样取首尾）。

- [ ] **Step 1: 加测试**：`HONG MING SOON`→`HS`；`HONG MING SOON BIN ABDUL RAHMAN`→`HR`；`Ali`→`A`；`lee wei-jie`→`LW`（连字符不拆，和 Teams 一样按空格分词）；`陈晨`→`晨`；`  `→`?`。
- [ ] **Step 2: 跑测试，确认失败**：`cd frontend; npx vitest run src/lib/format.test.ts`。
- [ ] **Step 3: 实现**（`words.at(-1)` 代替 `words[1]`，单个单词时不重复取）。
- [ ] **Step 4: 跑前端全部检查** → 全过（其他测试里写死 `initials` 结果的地方按新规则改）。

### Task 2: 一行省略号加悬停全名，完整显示的地方能换行

**Files:**
- Modify: `frontend/src/styles/controls.css`（加 `.name-clip`、`.name-wrap`）
- Modify（加类名和 `title`）：`frontend/src/chat/ConversationList.tsx`、`chat/ConversationPage.tsx`（头部）、`chat/MessageItem.tsx`（`.msg-author`、表情「谁点了」）、`chat/Composer.tsx`（@ 列表 `.pick-name`）、
  `search/SearchHitContent.tsx`（`.search-result-sender`）、`desktop/TitleBarSearch.tsx`（`.titlebar-option-text`）、`app/AppShell.tsx:107`（「我」的链接已有 `title`，名字文本加 `.name-clip`）
- Modify（加 `.name-wrap`）：`teams/MembersPage.tsx`、`admin/EmployeesTab.tsx`、`admin/ApplicationsTab.tsx`、`profile/ProfilePage.tsx`、`platform/PlatformPage.tsx`
- Modify: `frontend/src/styles/chat.css`、`app.css`、`search.css`、`titlebar.css`（给这些元素的 flex 父级加 `min-width: 0`，去掉和 `.name-clip` 冲突的旧规则）
- Test: `frontend/src/chat/longNames.test.tsx`（新建）

**Interfaces:**
- Produces:
  - `.name-clip { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }`（行内场景用 `display: inline-block; max-width: 100%`，按元素选一种，写在注释里）。
  - `.name-wrap { overflow-wrap: anywhere; word-break: normal }`。
  - 表情「谁点了」：现在的提示文字整串放进 `title`，可见部分不变。

- [ ] **Step 1: 写 `longNames.test.tsx`**（用一个 80 字的名字 `HONG MING SOON BIN ABDUL RAHMAN …` 渲染各组件）：
  - `message author keeps the full name`：`.msg-author` 的 `textContent` 是全名、`title` 是全名、有 `name-clip` 类。
  - `conversation list item`、`conversation header`、`mention picker`、`search hit sender`、`title bar option`：同上三条断言。
  - `members page wraps`：成员名元素有 `name-wrap`，没有 `name-clip`。
- [ ] **Step 2: 跑测试，确认失败。**
- [ ] **Step 3: 实现。**
- [ ] **Step 4: 跑前端全部检查** → 全过。

### Task 3: e2e 在窄窗口量一遍

**Files:**
- Create: `frontend/e2e/long-names.spec.ts`

**Interfaces:**
- Consumes: 计划 A 的 `newEmployee(request, displayName)`、`signInThroughUi`、`api`。

- [ ] **Step 1: 写测试**：
  - 准备：A = `newEmployee` 名字是 `HONG MING SOON BIN ABDUL RAHMAN BIN ISMAIL AL-HAFIZ WONG KAR WAI LEE CHONG WEI TAN` 截到 80 字，另加时间戳保证唯一（总长仍 ≤ 80）；
    B = 20 个汉字的名字；C = 80 个连在一起的字母（Review Focus 第 1 条）。A 建团队、邀请 B 和 C，A 发一条消息、和 B 开私聊、建 A+B+C 的小群。
  - 对每个视口 `{ width: 375, height: 812 }`、`{ width: 720, height: 480 }`，依次打开：频道、私聊、小群、成员页、搜索结果（搜那条消息）、个人资料：
    - `expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)`；
    - 发送按钮、头部的通知铃铛、成员按钮（在当前页面存在时）：取元素中心点 `document.elementFromPoint(x, y)`，断言就是这个按钮或它里面的元素（没被名字盖住）；
    - `page.screenshot({ path: test-results/long-names/<视口>-<页面>.png })`，给人看。
- [ ] **Step 2: 跑**：`cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npx playwright test e2e/long-names.spec.ts` → 先看失败的地方，回 Task 2 补 CSS，直到全过。
- [ ] **Step 3: 看一遍截图**，有挤压、文字盖住图标的地方补上，再跑一次。

### Task 4: 更新记录

- [ ] **Step 1: CHANGELOG「未发布 · 变更」**：「名字长也放得下：放不下的地方显示省略号，鼠标停上去看全名；成员页、管理后台、个人资料里完整显示。头像缩写改成第一个和最后一个单词的首字母（HONG MING SOON → HS）。」
- [ ] **Step 2: 全部检查跑一遍**（前端、e2e）→ 全过。
