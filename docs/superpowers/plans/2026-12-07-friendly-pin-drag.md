# 置顶会话拖动手感 Implementation Plan

**Goal:** 看得出能拖（⋮⋮ 把手），拿起的那一项浮起来（阴影、略放大、不透明），原位留浅色空位，别的项平滑让开，不再画紫线；手机长按拿起时震一下。

**Architecture:** 只改前端：`chat/ConversationList.tsx` 用 dnd-kit 的 `DragOverlay` 画拿起的那一项，去掉落点紫线的状态；`styles/chat.css`、`styles/mobile.css`。

**Spec:** `docs/superpowers/specs/2026-12-07-friendly-pin-drag-design.md`

## Global Constraints

- 不改后端、不加脚本；保留：鼠标移 5px 才算拖、手机长按 300ms、键盘（空格拿起、方向键、空格放下）和读屏提示、右键 / ⋯ 的「上移」「下移」、乐观更新和失败回滚。
- 把手绝对定位在行的左边，不占位置、不挡未读数；只在置顶项、只在鼠标移上去 / 键盘聚焦时出现；手机上不显示（长按整行）。
- 拿起时 `navigator.vibrate?.(15)`，只在触摸拿起时震（鼠标不震），没有这个函数就算了。
- 拖动时列表不跟着页面滚动（`touch-action: none` 只加在拿起后），到上下边缘自己滚（dnd-kit 的 autoScroll，默认开着，确认没被关）。

## 做的时候改的

- 设计写的是用 dnd-kit 的 `DragOverlay` 画浮层、原位留浅色空位。试了以后手机上长按拿起、松手（弹出菜单）之后，下一次长按就拿不起来了
  （e2e 的触屏测试每次都复现，换回不用浮层就好），所以改成让拿起的那一项自己浮起来：跟着手走、阴影、放大 2%、不透明，
  别的项 150ms 让开，空出它会落下的位置。看起来差不多，少了「原位置的浅色空位」。

## Task 1: 前端

- [ ] 测试（`chat/pinnedDrag.test.tsx` 加）：把手只在置顶项上；拿起后有浮层（`.pin-drag-overlay`）、原位有空位样式、没有 `.drop-line` 类的元素；
  触摸传感器拿起时 `navigator.vibrate` 被调用；菜单「上移」「下移」照旧。
- [ ] 实现 → `npx tsc -b --noEmit; npx oxlint src e2e; npx vitest run` 全过；现有置顶排序 e2e 照旧过。
- [ ] 截图看一遍拖动中的样子（e2e 里按住鼠标移动一半时截图，`E2E_SHOTS`）。
- [ ] CHANGELOG「未发布」记一条。
