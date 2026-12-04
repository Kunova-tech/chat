# 顶部搜索框下拉结果 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 桌面版顶部搜索框一打字就出下拉：上面是名字匹配的会话（马上出），下面是最新 5 条匹配的消息和文件（停 300 毫秒才搜），最后一行去全部结果。

**Architecture:** 纯前端。会话从已经加载的 `useConversations` 里过滤；消息用现有的 `GET /api/teams/{id}/search?q=&limit=5`，
用 react-query 按 `[teams, id, search, q, 'peek']` 缓存。搜索页的结果样子抽成共用组件。下拉按 WAI-ARIA combobox 做。

**Tech Stack:** React 19、react-router 7、@tanstack/react-query、vitest + Testing Library。

**Spec:** `docs/superpowers/specs/2026-12-04-titlebar-search-dropdown-design.md`

## Global Constraints

- 不改后端、不改 openapi（只用已有的 `limit` 参数）。网页版搜索页不变。
- 会话最多 4 个；消息 `limit=5`；停顿 300 毫秒才发请求；搜索词前后去空格，空的不出下拉，最长 100 字（和后端一样）。
- 文字中英都加（`i18n/zh.ts`、`en.ts`）；注释大白话中文；不写分号、单引号；不跑 prettier。
- 下拉整块 `-webkit-app-region: no-drag`。
- 改了用户看得到的行为，CHANGELOG「未发布」记一条。

## Review Focus

- 快速连打：只显示最后那个词的结果，不闪旧结果、不为每个字发请求 → Task 3 测试「only searches after a pause」。
- 用鼠标点下拉里的一行：输入框先失焦不能把下拉关掉导致点不到 → Task 3 测试「clicking a message opens it」用 mouseDown + click。
- 换团队时下拉里不能留着上一个团队的结果 → 查询键带 teamId；Task 3 测试「resets when the team changes」。
- 结果变了以后 ↑↓ 的选中行越界 → 文字一变选中行回到没有；Task 3 键盘测试覆盖。
- 搜索词里有 `%`、`_`、`&`、中文 → `encodeURIComponent`；Task 3 测试断言请求 URL 是 `q=a%26b`。

---

### Task 1: 搜索结果的样子抽成共用组件

**Files:**
- Create: `frontend/src/search/SearchHitContent.tsx`
- Modify: `frontend/src/search/SearchPage.tsx`（`SearchResult` 改用它）

**Interfaces:**
- Produces: `SearchHitContent({ hit, q, teamId }: { hit: SearchHit; q: string; teamId: string }): JSX.Element`，输出现在 `<Link>` 里面的头像和 `.search-result-main` 那段；
  `searchHitPath(teamId: string, hit: SearchHit): string` = `/t/${teamId}/c/${hit.conversationId}?m=${hit.messageId}&seq=${hit.seq}`。

- [ ] Step 1: 抽出来，`SearchResult` 变成 `<li><Link className="search-result" to={searchHitPath(...)} title=...><SearchHitContent .../></Link></li>`。
- [ ] Step 2: `npx vitest run src/search` 全过（行为不变，现有测试就是保障）。

### Task 2: 按名字找会话

**Files:**
- Create: `frontend/src/search/matchConversations.ts`、`frontend/src/search/matchConversations.test.ts`

**Interfaces:**
- Produces: `matchConversations<T>(items: T[], q: string, titleOf: (item: T) => string, max = 4): T[]`。
  不分大小写包含即可；名字以搜索词开头的排前面，其余保持原顺序；q 去空格后为空返回 `[]`。

- [ ] Step 1: 写测试 `matchConversations`：
  - `(['General','IT news','kirito'], 'it', id)` → `['IT news', 'kirito']`（开头匹配的排前）
  - `(['A1','A2','A3','A4','A5'], 'a', id)` → 长度 4
  - `(['General'], '   ', id)` → `[]`
  - `(['Général'], 'GÉN', id)` → `['Général']`
- [ ] Step 2: 跑，失败；实现；跑，通过。

### Task 3: 顶部搜索框的下拉

**Files:**
- Create: `frontend/src/desktop/TitleBarSearch.tsx`（从 `DesktopTitleBar.tsx` 搬出 `TitleBarSearch` 并加下拉）
- Modify: `frontend/src/desktop/DesktopTitleBar.tsx`、`frontend/src/styles/titlebar.css`、`frontend/src/i18n/zh.ts`、`en.ts`
- Test: `frontend/src/desktop/titlebar.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `SearchHitContent`、`searchHitPath`；Task 2 的 `matchConversations`；`useConversations`、`useMemberMap`、`conversationTitle`、`othersIn`、`useMe`。
- Produces: `TitleBarSearch({ teamId }: { teamId: string })`。新文字放 `titlebar` 下：`chats`（会话 / Chats）、`messages`（消息和文件 / Messages and files）、
  `searching`（搜索中… / Searching…）、`noMessages`（没有匹配的消息 / No matching messages）、`seeAll`（查看「{{q}}」的全部结果 / See all results for "{{q}}"）。

行为（spec 原文的落实）：
- 下拉在「框里有字（去空格后）且框有焦点且没被 Esc / 选中关掉」时出现；文字一改重新打开、选中行回到没有。
- 会话行：频道显示 `#`/锁图标，私聊、小群显示头像（同 `ConversationList`）；点了去 `/t/{teamId}/c/{id}`。
- 消息行：`useQuery` 键 `['teams', teamId, 'search', debouncedQ, 'peek']`，`enabled: debouncedQ !== ''`，地址 `search?q=${encodeURIComponent(q)}&limit=5`；
  防抖用组件里的 `useEffect` + `setTimeout(300)`（项目里没有现成的 hook，不加库）。
- 每一行都是 `role="option"`、`id` 唯一；输入框 `role="combobox"`、`aria-expanded`、`aria-controls`、`aria-activedescendant`、`aria-autocomplete="list"`；列表 `role="listbox"`。
- 键盘：↓/↑ 在 会话…消息…全部结果 之间循环移动；Enter 有选中行就打开它，否则去全部结果；Esc 下拉开着就关下拉，关着就沿用现在的（放弃没搜的字、失焦）。
- 列表 `onMouseDown={e => e.preventDefault()}`，点击不让输入框失焦；输入框 `onBlur` 关下拉。
- 打开会话或消息后关下拉、框清空（地址不是搜索页，原有的同步逻辑会清空）。

- [ ] Step 1: 写测试（都在 `titlebar.test.tsx`，handler 里加 `/api/teams/123/members` 返回 `[{userId:'u2',displayName:'kirito'},…]`，会话返回一个频道 `General`、一个和 u2 的私聊，搜索按 q 返回一条带 `fileName: 'Public Holiday 2027.pdf'` 的结果）：
  - `shows matching chats right away`：输入 `kir` → 立刻有 option `kirito`；没有 `General`。
  - `only searches after a pause`：用 `vi.useFakeTimers({ shouldAdvanceTime: true })`，连续输入 `p`、`pu`、`pub`，推进 299ms 时 fetch 里没有 search 请求；再推进到 300ms 后只有一次 `q=pub&limit=5`。
  - `clicking a message opens it`：输入 `public`，等到 option 里出现 `Public Holiday 2027.pdf`，对它 `mouseDown` 再 `click` → 地址是 `/t/123/c/<会话id>`、search 里有 `m=`；下拉关了、框是空的。
  - `keyboard picks a row, Enter with none picked opens all results`：输入 `kir` → ↓ 后 `aria-activedescendant` 指向 `kirito`，Enter → 去了私聊；再输入 `public`，直接 Enter → `/t/123/search?q=public`。
  - `Escape closes the list first`：输入 `kir`，Esc → listbox 不在、框还有焦点、值还是 `kir`；再 Esc → 失焦。
  - `encodes the query`：输入 `a&b` 等防抖后，请求 URL 含 `q=a%26b&limit=5`。
  - `resets when the team changes`：在 `/t/123` 打开下拉后 `router.navigate('/t/456')` → listbox 不在、框是空的。
- [ ] Step 2: 跑，失败。
- [ ] Step 3: 实现 `TitleBarSearch.tsx`、样式（下拉 `position:absolute` 贴在搜索框下面，`min-width:100%`，`max-height: min(480px, 70vh)` 内部滚动，`var(--deep)` 底、`var(--line)` 边、阴影，选中行 `var(--violet-soft)`，分组标题小号 `var(--slate)`）、文字。
- [ ] Step 4: `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全过。

### Task 4: 在桌面版里看 + 文档

- [ ] Step 1: `touch` 改过的文件，开发版桌面程序里：输入 `public` → 下拉里有 PDF；↑↓、Enter、Esc、点外面关掉；拖动标题栏空白处窗口能动，拖下拉不会拖窗口。
- [ ] Step 2: CHANGELOG「未发布」那条加上下拉的说明。
