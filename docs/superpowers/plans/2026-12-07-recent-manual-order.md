# 「最近」手动排序 Implementation Plan

**Goal:** 「聊天」页的「最近」能拖着排顺序并保存；没拖过照旧按时间；拖过以后新消息不跳，新聊天在最上面；「按时间排」恢复。

**Spec:** `docs/superpowers/specs/2026-12-07-recent-manual-order-design.md`

## 和设计不一样的地方

- 接口不用 `afterId`，改成每次把整个「最近」的顺序发过去：`PUT /api/chats/recent-order`，`{ "ids": [...] }`。
  服务器把这些聊天编成 1..n，这个人别的聊天的位置清空（新来的、没在列表里的自然排在最上面）。
  第一次拖不用服务器先按时间编号（前端看到的就是当时的顺序），也不用算中间值、重新编号。列表最多 1000 项。
  列表里有置顶的（置顶的拖到「最近」）就顺便取消置顶。
- 清掉手动顺序：`DELETE /api/chats/recent-order`。
- 同步：一个新事件 `chats.order`（发给自己的所有设备），`{ "ids": [...] }`，空数组就是回到按时间排。前端照着改缓存。
- 拖动时「最近」的项也会让开（和置顶一样）；置顶的拖进「最近」时，「最近」底下空出一格、落点往下的项让开。
- 置顶的拖进「最近」只在**手动排过**时落在松手的位置；没排过时只是取消置顶、照旧按时间排（不然只想取消置顶的人会不知不觉进了手动排序）。
- 拖动中不能让列表的布局变：拿着的项是自己跟着手走的，列表一推它就对着别的位置了（「最近」能排以后一拿起，乙就被白白挤开）。
  所以置顶是空的时候「放到这里置顶」的框改成叠在「最近」的标题上（不占位置），从下面拖进置顶时置顶的项只靠位移让开、不再在底下加空位。
- 刚放下的那一项不做 dnd-kit 的位置动画（它记的起点不对，会先跳一下再滑回来）。

## Task 1: 后端

- `V28__recent_position.sql`：`conversation_members.recent_position double precision`。
- `ConversationRow` / `Conversation` 加 `recentPosition`（团队频道一直是 null）。
- `ConversationService.setRecentOrder(userId, ids)`：去重检查（重复 400 `invalid_recent_order`），每个都要是自己是成员的聊天（不是成员 404，是频道 400），
  一条 SQL 编号，别的清空，列表里置顶的取消置顶；推 `chats.order`。`clearRecentOrder(userId)` 清空、推 `chats.order` 空数组。
- 测试 `RecentOrderTests`：编号、只认这次的列表、置顶的被取消、清空、不是成员 404、频道 400、重复 400、超过 1000 400、推送事件。

## Task 2: 前端

- `api/types.ts`：`recentPosition`；`api/chats.ts`：`setRecentOrder(ids)`、`clearRecentOrder()`；`chat/realtime.ts` 处理 `chats.order`。
- `listRules.ts`：`byRecentOrder(list)`：有任何手动位置时，没位置的在前（按时间），有位置的按位置；否则按时间。
- `ConversationList.tsx`：只有「聊天」页、筛选是「全部」时，「最近」的项可以拖（第二个 `SortableContext`）；
  在「最近」里换位置、置顶的拖进「最近」（手动排过，或者落在「最近」的项上）都发整个新顺序；拖进置顶照旧；
  菜单加「上移」「下移」；「最近」标题右边「按时间排」（只有手动排过才显示）。乐观更新、失败回滚。
- 文字 zh / en。

## Task 3: 测试和收尾

- 单元测试：排序规则、菜单上移下移、按时间排、事件。
- e2e：拖动换位置刷新还在；别人发消息不跳；新聊天在最上面；按时间排恢复；手机长按拖动。截图看一遍。
- openapi、events.md、CHANGELOG。
