# 团队「频道」手动排序 Implementation Plan

**Goal:** 团队的「频道」能拖着排顺序并保存，每个人排自己的；没拖过照旧默认频道在前、其余按名字；「按名字排」恢复。

**Spec:** `docs/superpowers/specs/2026-12-07-channel-manual-order-design.md`

## 和设计一样，补充几点

- 不加新列，沿用 `conversation_members.recent_position`：它的意思变成「我在下面那一组里的位置」，
  一组是聊天的「最近」（`team_id` 为空）或者一个团队的「频道」（按 `team_id` 分开）。
- 顺带修了一个隐患：「最近」的 `DELETE /api/chats/recent-order` 原来会把我所有的位置都清掉（包括以后频道的），现在只清聊天的。
- 前端把「最近」专用的存取函数改成按列表通用：`saveListOrder` / `clearListOrder` / `applyListOrder(teamId | null)`，`useListOrder(teamId | null)`；
  `listRules` 里 `sortRecent` 和新的 `sortChannels` 共用一个 `sortManual`。
- 顺带修了一个偶发的问题：别人新开聊天找我时，第一条消息先到会让列表重新拉取（已经有最新消息时间），随后到的建聊天推送比它旧，
  把最新消息时间盖回 null，按时间排时这个聊天落到最下面。现在合并推送时 `lastSeq` 只往前走。

## Task 1: 后端

- `ConversationRepository`：`channelsOfTeamAmong`；`setRecentOrder` → `setListOrder(userId, teamId, ids)`，`clearRecentOrder` → `clearListOrder(userId, teamId)`，都只动这一组。
- `ConversationService.setChannelOrder` / `clearChannelOrder`：不在团队 404；重复、里面有聊天 400 `invalid_channel_order`；没加入的、别的团队的、不存在的 404。推 `channels.order`。
- `PUT` / `DELETE /api/teams/{teamId}/channel-order`。
- 测试 `ChannelOrderTests`：按团队、按人分开；清一组不碰别的组；置顶的被取消；各种拒绝。

## Task 2: 前端

- 团队侧栏的 `PinnedDnd` 打开 `restOrderable`，频道列表包进 `SortableContext`；标题旁「按名字排」。
- `realtime.ts` 处理 `channels.order`；手机「团队」页用 `sortChannels`。
- 测试：`listRules.test.ts`（sortChannels）、`realtime.test.ts`（channels.order、旧推送不退回最新消息时间）、`channelOrder.test.tsx`（菜单下移存整份顺序、按名字排、显示存好的顺序）。
- e2e `channel-order.spec.ts`：拖着排、别人看到的不变、刷新还在、按名字排恢复。

## Task 2b: 手机「团队」页（上线后用户追加）

- 「团队」页每个展开的团队用 `TeamChannelsList`（同一个 `PinnedDnd`）：长按拖着排、拖进拖出置顶，长按不动弹菜单。
- 置顶是空的时候不显示「放到这里置顶」的框（这里没有分组标题，框会盖住第一个频道），要置顶用菜单。
- 「按名字排」放在团队名右边 ⋯ 的列表里（「频道按名字排」，排过才有）。
- 测试：`channelOrder.test.tsx` 手机两条；e2e 手机长按拖、刷新还在、⋯ 里恢复。

## Task 3: 文档

- openapi（新接口、`recentPosition` 说明）、events.md（`channels.order`）、CHANGELOG。
