# 桌面版标题栏和滚动条 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 桌面版顶部换成和界面同色、带搜索框的标题栏；全站滚动条换成细的圆角样式。

**Architecture:** 外壳用 Electron `titleBarStyle: 'hidden'` + `titleBarOverlay`，系统按钮仍由 Windows 画；网页在桌面版里多渲染一条 40px 的
`DesktopTitleBar`（根布局路由里，所有页面都有），通过新的 bridge 方法 `setTitleBarTheme` 让外壳的按钮颜色跟主题。滚动条是纯 CSS。

**Tech Stack:** Electron 45、React 19 + react-router、Vitest、CSS 变量（tokens.css）

**Spec:** `docs/superpowers/specs/2026-12-04-desktop-titlebar-design.md`

## Global Constraints

- 前端风格：不写分号、单引号、一行 120–130 字；文案 zh.ts 和 en.ts 都加；注释中文大白话。
- 改了 `desktop/src/preload.ts` 要同步改 `frontend/src/desktop/bridge.ts`。
- 外壳不接受网页传来的任意颜色：只收 `'dark' | 'light'`，颜色表在外壳里。
- 标题栏高 40px；颜色取 tokens：深色 `#0c1628` 底 / `#f5f7fa` 符号，浅色 `#f4f5fa` 底 / `#141a2e` 符号。
- 网页版（没有桌面外壳）界面不变。

## Review Focus

- 切换深浅色（个人资料或侧栏按钮）后，系统按钮底色要马上跟着变 → Task 3 的测试检查主题变化时调用 `setTitleBarTheme`。
- 登录页（没进团队）也要能拖动窗口、且不显示搜索框 → Task 3 测试 `/login` 下有标题栏、没有搜索按钮。
- 旧版外壳（没有 `setTitleBarTheme`）加载新网页：不显示标题栏，界面和网页版一样 → Task 3 测试。
- 搜索框和右侧系统按钮不能重叠：右边留出 `env(titlebar-area-*)` 算出的宽度，没有这个值时留 140px → Task 4 手动看。
- 搜索框点了要能进当前团队的搜索页并聚焦输入框 → Task 3 测试跳转地址。

---

### Task 1: 全站滚动条

**Files:**
- Modify: `frontend/src/styles/base.css`
- Modify: `frontend/src/styles/tokens.css`（加 `--scroll-thumb`、`--scroll-thumb-hover`，深浅各一）

- [ ] 加变量：深色 `rgb(255 255 255 / 0.14)` / 悬停 `0.26`；浅色 `rgb(20 26 46 / 0.18)` / 悬停 `0.32`。
- [ ] base.css：`* { scrollbar-width: thin; scrollbar-color: var(--scroll-thumb) transparent }`，
  加 `::-webkit-scrollbar` 宽高 8px、`::-webkit-scrollbar-thumb` 圆角 8px + 2px 透明边框（`background-clip: padding-box`）、
  `::-webkit-scrollbar-button { display: none }`、轨道透明、悬停用 hover 颜色。
- [ ] 在浏览器里看会话列表和聊天区：细条、无箭头、深浅色都清楚。

### Task 2: 外壳隐藏标题栏 + 主题接口

**Files:**
- Modify: `desktop/src/main.ts`（createWindow、registerIpc）
- Modify: `desktop/src/preload.ts`
- Modify: `desktop/src/links.ts` + `links.test.ts`（颜色表纯函数）
- Modify: `frontend/src/desktop/bridge.ts`

**Interfaces:**
- Produces: `titleBarColors(theme: unknown): { color: string; symbolColor: string; height: number }`（links.ts，不认识的值按深色）；
  preload `setTitleBarTheme(theme: 'dark' | 'light'): void` → IPC `titlebar:theme`；bridge 里是可选方法 `setTitleBarTheme?`。

- [ ] 测试 `the title bar colors follow the theme and ignore anything else`：`titleBarColors('light')` 是 `#f4f5fa`/`#141a2e`/40，
  `titleBarColors('dark')` 和 `titleBarColors('#ff0000')` 都是 `#0c1628`/`#f5f7fa`/40。
- [ ] `npm test` 看它失败，实现，再看通过。
- [ ] createWindow：`titleBarStyle: 'hidden'`、`titleBarOverlay: titleBarColors('dark')`；IPC `titlebar:theme` 只收 `isFromApp` 的，
  调 `win.setTitleBarOverlay(titleBarColors(theme))`。

### Task 3: 网页标题栏

**Files:**
- Create: `frontend/src/desktop/DesktopTitleBar.tsx`、`frontend/src/desktop/titlebar.test.tsx`
- Create: `frontend/src/app/RootLayout.tsx`
- Modify: `frontend/src/router.tsx`（所有路由包进 `{ element: <RootLayout />, children: [...] }`）
- Modify: `frontend/src/styles/app.css`、`frontend/src/i18n/zh.ts`、`en.ts`

**Interfaces:**
- Consumes: bridge `setTitleBarTheme?`。
- Produces: `RootLayout`：有 `desktop?.setTitleBarTheme` 时渲染 `<DesktopTitleBar />` + `<div className="root-body"><Outlet /></div>`，
  否则只渲染 `<Outlet />`。

- [ ] 测试（stub `window.chatDesktop`，在 import 路由之前；用 `vi.resetModules` 或动态 import）：
  - `/t/123` 下有搜索按钮，名字含「搜索」；点了 `router.state.location.pathname === '/t/123/search'`。
  - `/login` 下有标题栏（`role="banner"` 或 class）、没有搜索按钮。
  - 渲染后调用过 `setTitleBarTheme('dark')`；把 `document.documentElement.dataset.theme` 改成 `light` 后调用 `setTitleBarTheme('light')`。
  - 没有 `setTitleBarTheme` 的桥：没有标题栏。
- [ ] 跑测试看失败，实现，再跑通过。
- [ ] 搜索按钮文字 `titlebar.search`：zh「搜索」/ en「Search」，后面小字 `Ctrl+K`；主题用 MutationObserver 看 `data-theme`。
- [ ] CSS：`.titlebar` 高 40px、`-webkit-app-region: drag`、底边 `var(--line)`，右边
  `padding-right: calc(100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, calc(100vw - 140px)))`；
  按钮 `-webkit-app-region: no-drag`；有标题栏时 `#root` 竖排，`.root-body { flex: 1; min-height: 0 }`。

### Task 4: 在桌面版里验收 + 文档

- [ ] 前端三项检查、桌面版 `npm test`。
- [ ] `npm run dev` 开桌面版看：同色、能拖、双击最大化、悬停最大化出贴靠布局、切深浅色按钮跟着变、搜索框不压系统按钮。
- [ ] CHANGELOG「未发布」记一条；desktop/README 提一句标题栏；ADR-0013 的 preload 接口列表加 `setTitleBarTheme`。
