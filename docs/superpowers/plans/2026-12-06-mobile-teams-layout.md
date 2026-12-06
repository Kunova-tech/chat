# 手机版照 Teams 重新设计 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 宽度 ≤ 760px 的浏览器里，把左边竖栏换成 Teams 手机版的骨架：顶部栏 + 底部「聊天 / 团队 / 更多」标签栏 + 头像抽屉，会话整屏。

**Architecture:** `AppShell` 在「手机外框」条件成立时渲染新的 `MobileShell`（顶部栏、底部标签栏、头像抽屉），否则和现在一模一样。
聊天列表、频道条目、会话页、各种弹窗照用，只加参数和手机样式。新增 `/teams`、`/more` 两个页面（电脑宽度下跳回 `/chat`）。不动后端。

**Tech Stack:** React 19、react-router 8、TanStack Query 5、react-i18next、vitest + Testing Library（jsdom）、Playwright（系统 Edge）。

**Spec:** `docs/superpowers/specs/2026-12-06-mobile-teams-layout-design.md`（先读它，尤其「审阅后补充」）。

## Global Constraints

- 手机外框条件：`window.matchMedia('(max-width: 760px)')` 成立 **且** 不是桌面版（`hasDesktopTitleBar` 为假，`desktop/DesktopTitleBar.tsx`）。
  宽度 > 760px 或桌面版：页面和现在完全一样（现有测试一个都不能改坏）。
- 底部标签：聊天 `/chat`、团队 `/teams`、更多 `/more`，打开 App 默认「聊天」。
- 可点的东西至少 44×44px（手机外框里）。
- 样式只用 `styles/tokens.css` 的变量，深浅色都要对；手机外框样式放新文件 `styles/mobile.css`。
- 前端风格：不写分号、单引号、一行 120–130 字左右；**不跑 prettier**。注释和界面文字中文大白话。
- 每条新文案 `i18n/zh.ts` 和 `i18n/en.ts` 都加。
- localStorage 读写一律包 try/catch，读不到就用默认值。
- 弹出层用原生 `<dialog>` + `showModal()`。
- **不要自己提交**（项目规矩：只在用户要求时提交）。每个任务结束跑检查，不 commit。
- 检查命令（在 `frontend/` 里）：`npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run`。

## Review Focus

1. 在会话里、输入框有草稿时把窗口拉过 760px（转屏 / 拉窄）：还停在同一个会话，草稿还在。→ Task 1 加测试 `crossingBreakpointKeepsTheConversation`。
2. 一个团队都没有的人点「团队」：看到一句说明（「你还没有加入任何团队，团队由管理员添加」），不是空白。→ Task 4 `teamsTabWithoutTeamsExplains`。
3. 浏览器不让用 localStorage（无痕模式、抛异常）：团队页照样显示，按默认展开。→ Task 4 `teamsOpenStateSurvivesBrokenStorage`。
4. 「未读」「群聊」筛选后一个都没有：显示「没有符合的聊天」，不显示「还没有聊天」那句误导人的话。→ Task 3 `filterWithNoMatchSaysSo`。
5. 手机上从通知或链接直接打开 `/t/:teamId/c/:id`，点返回：到 `/teams`，那个团队是展开的。→ Task 4 `channelBackGoesToTeamsExpanded`。

---

## 文件一览

| 文件 | 做什么 |
|---|---|
| Create `frontend/src/app/mobile/useMobileShell.ts` | `useMobileShell()`：手机外框条件 |
| Create `frontend/src/app/mobile/screens.ts` | `mobileScreen(pathname)`：每个地址在手机上是「标签页」「子页面」还是「整屏会话」，标题是什么 |
| Create `frontend/src/app/mobile/MobileShell.tsx` | 顶部栏、底部标签栏、内容区 |
| Create `frontend/src/app/mobile/MeDrawer.tsx` | 头像抽屉菜单 |
| Create `frontend/src/ui/Sheet.tsx` | 从左边或底部滑出的弹出层（原生 dialog） |
| Create `frontend/src/teams/TeamsPage.tsx` | `/teams`：可展开的团队 + 频道 |
| Create `frontend/src/teams/teamsOpenState.ts` | 团队展开状态（localStorage） |
| Create `frontend/src/app/mobile/MorePage.tsx` | `/more` |
| Create `frontend/src/styles/mobile.css` | 手机外框样式 |
| Create `frontend/src/test/media.ts` | 测试里模拟手机 / 电脑宽度 |
| Create `frontend/src/app/mobile/mobileShell.test.tsx` | 本计划的组件测试 |
| Create `frontend/scripts/make-icons.mjs` | 从 `favicon.svg` 生成 PNG 图标 |
| Create `frontend/e2e/mobile.spec.ts` | 手机尺寸的完整流程 |
| Modify `frontend/src/app/AppShell.tsx` | 条件成立时渲染 `MobileShell` |
| Modify `frontend/src/router.tsx` | 加 `/teams`、`/more` |
| Modify `frontend/src/chat/ConversationList.tsx` | `ChatList` 加筛选和浮动按钮；导出 `ConversationItem`、`canCreateChannel`、`byRecent` |
| Modify `frontend/src/chat/ChatsPage.tsx`、`chat/ChatHome.tsx`、`chat/ConversationPage.tsx` | 手机上的列表、跳转、返回地址 |
| Modify `frontend/src/ui/Preferences.tsx` | 导出 `useChooseLanguage`、`useToggleTheme` |
| Modify `frontend/src/profile/ProfilePage.tsx`、`notifications/NotificationSettings.tsx` | `#notifications` 滚到通知那一节 |
| Modify `frontend/src/lib/theme.ts` | 换深浅色时同步 `<meta name="theme-color">` |
| Modify `frontend/index.html`、`frontend/vite.config.ts` | viewport、图标、manifest |
| Modify `frontend/e2e/long-names.spec.ts` | 团队页和成员入口换了位置 |
| Modify `frontend/src/i18n/zh.ts`、`en.ts`、`CHANGELOG.md`、`CLAUDE.md` | 文案、记录 |

新文案统一放在 `mobile` 命名空间（`zh.ts` 顶层加 `mobile: { … }`），下面各任务列出要用的 key 和中文；英文照意思写。

---

### Task 1: 手机外框（顶部栏 + 底部标签栏）

**Files:**
- Create: `frontend/src/test/media.ts`、`frontend/src/app/mobile/useMobileShell.ts`、`frontend/src/app/mobile/screens.ts`、
  `frontend/src/app/mobile/MobileShell.tsx`、`frontend/src/styles/mobile.css`、`frontend/src/app/mobile/mobileShell.test.tsx`
- Modify: `frontend/src/app/AppShell.tsx`

**Interfaces:**
- Produces:
  - `stubViewport(mobile: boolean): { setMobile(next: boolean): void }`（`test/media.ts`）：用 `vi.stubGlobal('matchMedia', …)` 模拟，
    `setMobile` 改值并触发已注册的 change 监听。
  - `useMobileShell(): boolean`
  - `type MobileScreen = { kind: 'tab'; tab: 'chats' | 'teams' | 'more'; titleKey: string } | { kind: 'sub'; titleKey: string; back: string } | { kind: 'conversation' }`
  - `mobileScreen(pathname: string): MobileScreen`，规则：
    - `/chat` → tab chats `mobile.tabs.chats`；`/teams` → tab teams；`/more`、`/search` → tab more（标题 `mobile.tabs.more` / `search.title`）
    - `/chat/c/:id`、`/t/:teamId/c/:id` → conversation
    - `/profile` → sub `profile.title`，back `/chat`；`/admin` → sub `admin.title`，back `/more`；`/t/:teamId/members` → sub `teams.nav.members`，back `/teams`
    - 其他 → tab chats
  - `MobileShell({ teams }: { teams: Team[] })`：渲染 `<div className="app app-mobile">`，里面顶部栏、`<main id="main">`（`UpdateBanner`、`ConnectionBanner`、`<Outlet context={当前团队}>`）、底部标签栏。
    conversation 时顶部栏和标签栏都不渲染。子页面的顶部栏：返回按钮（`ArrowLeftIcon`，aria-label `common.back`）+ 标题；标签页的顶部栏：自己的头像按钮（打开 Task 2 的抽屉，这个任务先只渲染按钮）+ 标题 + 搜索链接（`/search`，`SearchIcon`）。
  - 标签栏是 `<nav aria-label={t('mobile.tabs.label')}>`，三个 `NavLink`，未读数沿用 `useRailUnread(teams)`：聊天 = `unread.chats`，团队 = 所有团队之和；
    数字用 `RailBadge`，有未读时链接名字加 `chat.unreadSuffix`（和竖栏一样，便于读屏和测试）。
- 文案：`mobile.tabs.label` 主导航、`mobile.tabs.chats` 聊天、`mobile.tabs.teams` 团队、`mobile.tabs.more` 更多、`mobile.openMenu` 打开我的菜单。

- [ ] **Step 1: 写失败的测试**（`mobileShell.test.tsx`，后端假数据照 `chat/chats.test.tsx` 的 `backend()` 写法复制一份精简版）

```tsx
it('mobileShowsTabBarNotRail', async () => {
  stubViewport(true)
  renderAt('/chat', handler)  // 1 个团队 t1，聊天 d1 未读 2，频道未读 3
  const nav = await screen.findByRole('navigation', { name: '主导航' })
  expect(within(nav).getByRole('link', { name: '聊天 条未读' })).toHaveAttribute('aria-current', 'page')
  await waitFor(() => expect(within(nav).getByRole('link', { name: '团队 条未读' })).toHaveTextContent('3'))
  expect(within(nav).getByRole('link', { name: '更多' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: /团队栏|teams\.rail/ })).not.toBeInTheDocument()  // 用 t('teams.rail') 的实际中文
})

it('conversationHidesBars', async () => {
  stubViewport(true)
  renderAt('/chat/c/d1', handler)
  expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
})

it('desktopWidthKeepsTheRail', async () => {
  stubViewport(false)
  renderAt('/chat', handler)
  expect(await screen.findByRole('navigation', { name: /* t('teams.rail') */ }) ).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
})

it('desktopAppNeverGetsTheMobileShell', async () => {
  // vi.mock('../../desktop/DesktopTitleBar', 带 hasDesktopTitleBar: true) 放在单独的 describe / 文件里
  stubViewport(true)
  renderAt('/chat', handler)
  expect(screen.queryByRole('navigation', { name: '主导航' })).not.toBeInTheDocument()
})

it('crossingBreakpointKeepsTheConversation', async () => {
  const media = stubViewport(true)
  const { router } = renderAt('/chat/c/d1', handler)
  fireEvent.change(await screen.findByRole('textbox', { name: /* 输入框的名字 */ }), { target: { value: '草稿' } })
  act(() => media.setMobile(false))
  expect(router.state.location.pathname).toBe('/chat/c/d1')
  expect(await screen.findByRole('textbox', { name: /* 同上 */ })).toHaveValue('草稿')
})

it('mobileScreenRules', () => {
  expect(mobileScreen('/chat')).toEqual({ kind: 'tab', tab: 'chats', titleKey: 'mobile.tabs.chats' })
  expect(mobileScreen('/t/t1/c/c1')).toEqual({ kind: 'conversation' })
  expect(mobileScreen('/t/t1/members')).toEqual({ kind: 'sub', titleKey: 'teams.nav.members', back: '/teams' })
  expect(mobileScreen('/admin')).toEqual({ kind: 'sub', titleKey: 'admin.title', back: '/more' })
})
```

`desktopAppNeverGetsTheMobileShell` 要 mock 模块，放进单独文件 `app/mobile/desktopApp.test.tsx`。
`chats.test.tsx` 和 `longNames.test.tsx` 里现有的 matchMedia 桩改用 `stubViewport(false)`。

- [ ] **Step 2: 跑测试，确认失败**

Run: `npx vitest run src/app/mobile`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `useMobileShell`（`useMediaQuery(MOBILE) && !hasDesktopTitleBar`）、`mobileScreen`、`MobileShell`；
  `AppShell` 里在 hooks（`useRealtime` 等，原样保留）之后：`if (mobile) return <MobileShell teams={teams.data ?? []} />`。
  `mobile.css` 在 `MobileShell` 里 import：`.app-mobile` 用 grid（顶部栏 / 内容 / 标签栏三行），标签栏贴底；先不管安全区（Task 6）。
  `/profile`、`/admin` 的 `admin.title`、`profile.title` 如果 key 不存在，用页面现有标题的 key。

- [ ] **Step 4: 跑测试，确认通过；跑全部检查**

Run: `npx vitest run; npx tsc -b --noEmit; npx oxlint src e2e`
Expected: 全部 PASS，没有 lint 报错

---

### Task 2: 头像抽屉

**Files:**
- Create: `frontend/src/ui/Sheet.tsx`、`frontend/src/app/mobile/MeDrawer.tsx`
- Modify: `frontend/src/ui/Preferences.tsx`、`frontend/src/app/mobile/MobileShell.tsx`、`frontend/src/profile/ProfilePage.tsx`、
  `frontend/src/notifications/NotificationSettings.tsx`、`frontend/src/styles/mobile.css`、测试文件

**Interfaces:**
- Consumes: Task 1 的 `MobileShell` 头像按钮。
- Produces:
  - `Sheet({ open, onClose, side, label, children }: { open: boolean; onClose: () => void; side: 'left' | 'bottom'; label: string; children: ReactNode })`：
    原生 `<dialog className={`sheet sheet-${side}`} aria-label={label}>`，`showModal()` 打开，点背景或 Esc 关，关闭事件只认自己（照 `ui/Dialog.tsx`）。
    滑出动画尊重 `prefers-reduced-motion`。Task 4 的团队 ⋯ 菜单也用它（`side: 'bottom'`）。
  - `useChooseLanguage(): (lang: Lang) => void`、`useToggleTheme(): { theme: Resolved; toggle(): void }`，从 `ui/Preferences.tsx` 导出，`ThemeToggle`、`LanguageMenu` 改用它们。
  - `MeDrawer({ open, onClose }: { open: boolean; onClose: () => void })`：头部头像 + 名字；然后一列：
    个人资料（`/profile`）、通知（`/profile#notifications`）、深浅色（右边写现在的「深色 / 浅色」，点一下切换）、
    语言（中文 / English 两个按钮，现在的那个 `aria-pressed`）、管理后台（只有 `role === 'superadmin'`，`/admin`）、退出登录（`useLogout` 后去 `/login`，和竖栏一样）。
    点了链接就关抽屉。
  - 通知那一节：`NotificationSettings` 的 `<section>` 加 `id="notifications"`；`ProfilePage` 在 `location.hash === '#notifications'` 时挂载后 `scrollIntoView`。
- 文案：`mobile.me.title` 我的菜单、`mobile.me.profile` 个人资料、`mobile.me.notifications` 通知、`mobile.me.theme` 深浅色、
  `mobile.me.dark` 深色、`mobile.me.light` 浅色、`mobile.me.language` 语言、`mobile.me.admin` 管理后台。退出用现有 `common.signOut`。

- [ ] **Step 1: 写失败的测试**

```tsx
it('avatarOpensMeDrawerWithEverythingTheRailHad', async () => {
  stubViewport(true)
  renderAt('/chat', handler)  // me = 管理员
  fireEvent.click(await screen.findByRole('button', { name: '打开我的菜单' }))
  const drawer = screen.getByRole('dialog', { name: '我的菜单' })
  for (const name of ['个人资料', '通知', '管理后台']) expect(within(drawer).getByRole('link', { name })).toBeInTheDocument()
  expect(within(drawer).getByRole('button', { name: /深浅色/ })).toBeInTheDocument()
  expect(within(drawer).getByRole('button', { name: 'English' })).toBeInTheDocument()
  expect(within(drawer).getByRole('button', { name: '退出登录' /* common.signOut 的中文 */ })).toBeInTheDocument()
})

it('employeeDoesNotSeeAdminInDrawer', async () => { /* me.role = 'employee'，抽屉里没有「管理后台」 */ })

it('drawerSignOutGoesToLogin', async () => {
  // 点退出 → POST 登出接口（看 api/account 的 useLogout 用哪个地址）→ router 到 /login
})
```

- [ ] **Step 2: 跑测试确认失败** — `npx vitest run src/app/mobile`，Expected: FAIL
- [ ] **Step 3: 实现** 上面的接口；`mobile.css` 加 `.sheet-left`（左边 82% 宽、整高）和 `.sheet-bottom`（底部、圆角顶）。
- [ ] **Step 4: 跑全部检查** — `npx vitest run; npx tsc -b --noEmit; npx oxlint src e2e`，Expected: PASS

---

### Task 3: 聊天标签（筛选 + 浮动「新聊天」）

**Files:**
- Modify: `frontend/src/chat/ConversationList.tsx`、`frontend/src/chat/ChatsPage.tsx`、`frontend/src/styles/mobile.css`、测试文件

**Interfaces:**
- Produces:
  - `type ChatFilter = 'all' | 'unread' | 'group'`
  - `ChatList({ listenForNew = false, mobile = false }: { listenForNew?: boolean; mobile?: boolean })`：`mobile` 时
    - 顶上一排筛选按钮（`role="group"`，`aria-label` = `mobile.filter.label`，每个按钮 `aria-pressed`）：全部 / 未读（`unreadCount > 0`）/ 群聊（`type === 'group'`）；
      筛选对置顶区和最近区都生效；筛选状态只在页面里（不记住）。
    - 不渲染顶上的 `chat-new` 大按钮，改成右下角浮动按钮 `className="chat-fab"`（`aria-label` = `chats.new`，`PencilIcon`），点了打开 `NewChatDialog`。
    - 一个都没有：全部 → 原来的 `chats.empty`；未读 / 群聊 → `mobile.filter.none`。
  - `ChatsPage` 手机外框下渲染 `<div className="chat-home-mobile"><ChatList mobile listenForNew /></div>`（用 `useMobileShell()` 代替 `useMediaQuery(MOBILE)`）。
  - 导出 `ConversationItem`、`byRecent`、`canCreateChannel` 给 Task 4。
- 文案：`mobile.filter.label` 筛选聊天、`mobile.filter.all` 全部、`mobile.filter.unread` 未读、`mobile.filter.group` 群聊、`mobile.filter.none` 没有符合的聊天。

- [ ] **Step 1: 写失败的测试**

```tsx
it('chatFiltersNarrowTheList', async () => {
  stubViewport(true)
  // chats: d1（私聊，未读 2）、d2（私聊，已读）、g1（小群，已读）
  renderAt('/chat', handler)
  const filters = await screen.findByRole('group', { name: '筛选聊天' })
  fireEvent.click(within(filters).getByRole('button', { name: '未读' }))
  expect(screen.getAllByRole('link', { name: /王芳|李娜|.../ })).toHaveLength(1)   // 只剩 d1；按 conversationTitle 的实际结果写
  fireEvent.click(within(filters).getByRole('button', { name: '群聊' }))
  // 只剩 g1
})

it('filterWithNoMatchSaysSo', async () => {
  stubViewport(true)
  // chats: 只有一个已读私聊
  fireEvent.click(/* 未读 */)
  expect(screen.getByText('没有符合的聊天')).toBeInTheDocument()
  expect(screen.queryByText('还没有聊天。点「新聊天」找同事聊天。')).not.toBeInTheDocument()
})

it('fabOpensNewChat', async () => {
  stubViewport(true)
  renderAt('/chat', handler)
  fireEvent.click(await screen.findByRole('button', { name: '新聊天' }))
  expect(screen.getByLabelText('搜索同事（名字或邮箱）')).toBeInTheDocument()
})
```

- [ ] **Step 2: 跑测试确认失败** — Expected: FAIL
- [ ] **Step 3: 实现**；`.chat-fab` 固定在内容区右下、标签栏上方（`bottom: calc(标签栏高度 + 16px)`），56×56、`--iris` 底色。
- [ ] **Step 4: 跑全部检查** — Expected: PASS（`chats.test.tsx` 的电脑宽度测试不受影响）

---

### Task 4: 团队标签（`/teams`）

**Files:**
- Create: `frontend/src/teams/TeamsPage.tsx`、`frontend/src/teams/teamsOpenState.ts`
- Modify: `frontend/src/router.tsx`、`frontend/src/chat/ChatHome.tsx`、`frontend/src/chat/ConversationPage.tsx`、`frontend/src/styles/mobile.css`、测试文件

**Interfaces:**
- Consumes: Task 2 的 `Sheet`；Task 3 导出的 `ConversationItem`、`byRecent`、`canCreateChannel`；现有 `BrowseChannelsDialog`、`NewChannelDialog`（`chat/dialogs.tsx`）。
- Produces:
  - `readOpenTeams(): string[] | null`、`writeOpenTeams(ids: string[]): void`（localStorage key `chat:mobile:open-teams`，异常时读返回 `null`、写什么也不做）。
  - `initialOpen(teams: Team[], unread: Record<string, number>, saved: string[] | null, focus?: string): Set<string>`：
    有 `saved` 用 saved（去掉已经不存在的团队）；没有时：只有一个团队就展开它，否则展开有未读的；`focus` 一定展开。
  - `TeamsPage()`：电脑外框下 `<Navigate to="/chat" replace />`。手机下：
    - 没有团队：`mobile.teams.none`。
    - 每个团队一个 `<section>`：标题行是按钮（`aria-expanded`，团队方块 `teamInitials` + 名字 + 未读数）+ ⋯ 按钮（`aria-label` = `mobile.teams.actions`，带团队名）。
    - 展开后列频道：置顶的在最前（`PinIcon` 标记，按 `byRecent`），然后其余频道按 `ConversationList` 现在的排序（默认频道先、再按名字），条目用 `ConversationItem`。
    - ⋯ 打开 `Sheet side="bottom"`：成员（`/t/:id/members`）、浏览频道（开 `BrowseChannelsDialog`）、新建频道（`canCreateChannel` 为真才有，开 `NewChannelDialog`）、
      管理团队（`role === 'superadmin'` 才有，`/admin?tab=teams`）。
    - 展开 / 收起时 `writeOpenTeams`。
    - 地址上的 `?open=<teamId>` 作为 `focus`。
  - 路由：`/teams` → `TeamsPage`，放在 `AppShell` 的 children 里。
  - `ChatHome`：手机外框下 `<Navigate to={`/teams?open=${team.id}`} replace />`（替换现在的 `chat-home-mobile` 频道列表）。
  - `ConversationPage`：`home` 改成 `useConversationHome(c)`：手机外框下频道 → `/teams?open=<teamId>`，私聊小群 → `/chat`；电脑下不变。离开频道后的跳转也用它。
  - 手机外框里不渲染 `TeamTabs`（Task 1 的 `MobileShell` 本来就不渲染，确认即可）。
- 文案：`mobile.teams.none` 你还没有加入任何团队。团队由管理员添加。、`mobile.teams.actions` 「{{name}}」的更多操作、
  `mobile.teams.expand` 展开、`mobile.teams.collapse` 收起、`mobile.teams.manage` 管理团队。成员 / 浏览频道 / 新建频道沿用 `teams.nav.members`、`chat.browseChannels`、`chat.newChannel`。

- [ ] **Step 1: 写失败的测试**

```tsx
it('teamsTabListsTeamsAndChannels', async () => {
  stubViewport(true)
  // teams: t1 IT；channels: General（默认）、Random（置顶）
  renderAt('/teams', handler)
  const section = await screen.findByRole('button', { name: /IT/, expanded: true })  // 只有一个团队 → 展开
  expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(expect.arrayContaining(['Random', 'General']))
  // Random 在 General 前面
})

it('teamActionsSheet', async () => {
  // 点 ⋯ → 有「成员」「浏览频道」；team.role='member' 时没有「新建频道」；me 不是管理员时没有「管理团队」
})

it('teamsTabWithoutTeamsExplains', async () => {
  stubViewport(true)
  renderAt('/teams', backend({ teams: [] }).handler)
  expect(await screen.findByText('你还没有加入任何团队。团队由管理员添加。')).toBeInTheDocument()
})

it('teamsOpenStateSurvivesBrokenStorage', async () => {
  stubViewport(true)
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
  renderAt('/teams', handler)
  fireEvent.click(await screen.findByRole('button', { name: /IT/, expanded: true }))
  expect(screen.getByRole('button', { name: /IT/, expanded: false })).toBeInTheDocument()
})

it('channelBackGoesToTeamsExpanded', async () => {
  stubViewport(true)
  // 两个团队 t1、t2，都没有未读
  const { router } = renderAt('/t/t1/c/c1', handler)
  fireEvent.click(await screen.findByRole('link', { name: '返回' /* common.back */ }))
  await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/teams?open=t1'))
  expect(await screen.findByRole('button', { name: /IT/, expanded: true })).toBeInTheDocument()
})

it('teamHomeOnMobileGoesToTeams', async () => { /* /t/t1 → /teams?open=t1 */ })
it('teamsOnDesktopGoesToChats', async () => { /* stubViewport(false)，/teams → /chat */ })

it('initialOpenRules', () => {
  // 单元测试 initialOpen：saved 里不存在的团队被去掉；saved 为 null 时展开有未读的；focus 一定展开
})
```

假后端要支持第二个团队 `t2` 的 `/api/teams/t2/conversations`。

- [ ] **Step 2: 跑测试确认失败** — Expected: FAIL
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑全部检查** — Expected: PASS

---

### Task 5: 更多标签（`/more`）和子页面

**Files:**
- Create: `frontend/src/app/mobile/MorePage.tsx`
- Modify: `frontend/src/router.tsx`、测试文件

**Interfaces:**
- Produces: `MorePage()`：电脑外框下 `<Navigate to="/chat" replace />`；手机下一个列表：搜索（`/search`，`SearchIcon`）、管理后台（只有管理员，`ShieldIcon`，`/admin`）。
  不放没做的功能的占位。路由 `/more` 放在 `AppShell` children 里。
- `/search` 在手机上属于「更多」标签（Task 1 的 `mobileScreen` 已定），标签栏「更多」高亮：`NavLink` 对 `/more` 用自定义 `className`，在 `/search` 时也算 active。

- [ ] **Step 1: 写失败的测试**

```tsx
it('moreTabHasSearchAndAdminForAdmins', async () => {
  stubViewport(true)
  renderAt('/more', handler)  // me = 管理员
  expect(await screen.findByRole('link', { name: '搜索' /* search.title */ })).toHaveAttribute('href', '/search')
  expect(screen.getByRole('link', { name: '管理后台' })).toHaveAttribute('href', '/admin')
})
it('moreTabHidesAdminForEmployees', async () => { /* 没有「管理后台」 */ })
it('searchKeepsMoreTabActive', async () => {
  stubViewport(true)
  renderAt('/search', handler)
  expect(await screen.findByRole('link', { name: '更多' })).toHaveAttribute('aria-current', 'page')
})
it('subPageShowsBack', async () => {
  stubViewport(true)
  renderAt('/t/t1/members', handler)
  expect(await screen.findByRole('link', { name: '返回' })).toHaveAttribute('href', '/teams')
})
```

- [ ] **Step 2: 跑测试确认失败** — Expected: FAIL
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑全部检查** — Expected: PASS

---

### Task 6: 刘海、键盘、手指尺寸、PWA 图标

**Files:**
- Create: `frontend/scripts/make-icons.mjs`，生成 `frontend/public/icons/icon-192.png`、`icon-512.png`、`maskable-512.png`、`apple-touch-icon.png`
- Modify: `frontend/index.html`、`frontend/vite.config.ts`、`frontend/src/lib/theme.ts`、`frontend/src/styles/mobile.css`、`frontend/src/app/mobile/MobileShell.tsx`

**Interfaces:**
- `index.html`：
  - viewport 改成 `width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content`
  - `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />`
- `lib/theme.ts` 的 `applyTheme`：同时把 `meta[name="theme-color"]` 设成深色 `#0c1628` / 浅色 `#f4f5fa`。
- `vite.config.ts` manifest 的 `icons`：保留 svg，再加 `icon-192.png`（192x192）、`icon-512.png`（512x512）、`maskable-512.png`（512x512，`purpose: 'maskable'`）。
- `make-icons.mjs`：用 `@playwright/test` 的 `chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })`
  把 `public/favicon.svg` 画到页面上截图：普通图标透明底、图案占满；maskable 和 apple-touch-icon 用 `#0c1628` 底、图案占中间 70%（maskable 安全区）。
  运行：`node scripts/make-icons.mjs`，生成的 PNG 提交进仓库（脚本只在换图标时再跑）。
- `MobileShell` 加 `useVisualViewportHeight()`：`visualViewport` 存在时把高度写进 `--vvh`（resize 时更新，卸载时移除监听）。
- `mobile.css`：
  - `.app-mobile { height: var(--vvh, 100dvh) }`，内容区自己滚动，页面本身不滚。
  - 顶部栏 `padding-top: env(safe-area-inset-top)`；标签栏、会话输入框 `padding-bottom: max(8px, env(safe-area-inset-bottom))`；左右 `env(safe-area-inset-left/right)`；抽屉同理。
  - 手机外框里的 `.icon-button`、标签、列表条目、筛选按钮最小 44×44px。

- [ ] **Step 1: 生成图标** — Run: `cd frontend; node scripts/make-icons.mjs`；Expected: `public/icons/` 下四个 PNG，尺寸用 PowerShell `System.Drawing` 读出来对得上（192、512、512、180）。
- [ ] **Step 2: 跑检查和构建** — Run: `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run; npm run build`；Expected: PASS，`dist/manifest.webmanifest` 里有三个 PNG 图标。
- [ ] **Step 3: 在手机尺寸下看一遍**（Browser 面板 `resize_window` mobile 预设，或者 Edge 开发者工具 375×812）：
  标签栏不盖输入框；会话里点输入框（模拟键盘时用 Edge 设备模式）输入框还在可见区；深浅色切换时状态栏颜色跟着变。截图给用户看。

---

### Task 7: 端到端测试和文档

**Files:**
- Create: `frontend/e2e/mobile.spec.ts`
- Modify: `frontend/e2e/long-names.spec.ts`、`CHANGELOG.md`、`CLAUDE.md`

**Interfaces:**
- Consumes: `e2e/helpers.ts` 的 `newEmployee`、`adminCreatesTeam`、`signInThroughUi`、`newDevice`、`startChatThroughUi`（看它是不是靠竖栏里的按钮；如果是，手机上改点浮动按钮，给 helper 加一个 `{ mobile: true }` 参数）。

- [ ] **Step 1: 写 `mobile.spec.ts`**（视口 375×812）：
  两个新员工 A、B，管理员建团队（A、B 都在）。A 登录 →
  在「主导航」看到聊天 / 团队 / 更多 → 点浮动「新聊天」按邮箱选 B → 发一条消息 → B 的页面 1 秒内看到 →
  A 点返回回到 `/chat`，列表里有这个聊天 → 点「团队」→ 团队展开、点默认频道 → 返回到 `/teams?open=<id>` →
  点 ⋯ →「成员」→ 看到 B → 返回 → 点头像 → 抽屉里切到 English → 标签栏变成 Chats / Teams / More → 切回中文 → 退出登录 → 到 `/login`。
  每一步检查 `document.documentElement.scrollWidth <= innerWidth`（没有横向滚动）。
- [ ] **Step 2: 改 `long-names.spec.ts`**：
  - 「团队首页」那一段改成打开 `/teams?open=<teamId>`，频道条目在 `.teams-page .convo-item` 里（类名按 Task 4 实际写的）。
  - `membersTab`（`.team-tabs` 里的「成员」）改成团队行的 ⋯ 按钮，检查它没被长团队名挤走。
  - `/chat` 的「新聊天」按钮现在是浮动按钮，`expectOnTop` 照样检查。
  - 720×480 在浏览器里也是手机外框（桌面版才不是），保持两个视口都跑。
- [ ] **Step 3: 跑 e2e** — 需要 Docker、后端在跑（见 CLAUDE.md；邮件限流 429 时清 Redis 的 `chat:limit:mail:*`）。
  Run: `cd frontend; npx tsc -p tsconfig.e2e.json --noEmit; npx playwright test e2e/mobile.spec.ts e2e/long-names.spec.ts`
  Expected: PASS。再跑一遍全部 `npm run e2e`，电脑宽度的用例全过。
- [ ] **Step 4: 文档**
  - `CHANGELOG.md`「未发布」加一条：手机上换成 Teams 那样的布局：底部「聊天 / 团队 / 更多」，点头像打开菜单（语言、深浅色、管理后台、退出都在这里），会话占满整屏；
    「团队」里所有团队可以展开看频道；iPhone 添加到主屏幕后图标正常。
  - `CLAUDE.md`「代码在哪」的前端一条加：手机外框在 `app/mobile/`（≤ 760px 且不是桌面版），`/teams`、`/more` 只在手机上有。
- [ ] **Step 5: 全部检查最后一遍** — `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run`，Expected: PASS。然后告诉用户可以提交了（不自己提交）。
