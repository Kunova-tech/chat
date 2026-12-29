import type { Conversation, Team } from '../api/types'

/** 最近有消息的在前 */
export const byRecent = (a: Conversation, b: Conversation) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')

/** 频道的默认顺序：默认频道在最前，其余按名字 */
export const byChannelOrder = (a: Conversation, b: Conversation) =>
  Number(b.isDefault) - Number(a.isDefault) || (a.name ?? '').localeCompare(b.name ?? '')

/**
 * 能手动排的一组（「最近」「频道」）的顺序。manual：这份列表手动排过（随便哪个有位置）。
 * 排过就按位置，没位置的（新来的）放最上面、它们之间照默认顺序；没排过就照默认顺序
 */
function sortManual(list: Conversation[], manual: boolean, byDefault: (a: Conversation, b: Conversation) => number) {
  if (!manual) return [...list].sort(byDefault)
  return [...list].sort((a, b) => {
    const pa = a.recentPosition ?? null
    const pb = b.recentPosition ?? null
    if (pa === null && pb === null) return byDefault(a, b)
    if (pa === null) return -1
    if (pb === null) return 1
    return pa - pb
  })
}

/** 「最近」：默认按时间 */
export const sortRecent = (list: Conversation[], manual: boolean) => sortManual(list, manual, byRecent)

/** 团队的「频道」：默认是默认频道在前、其余按名字 */
export const sortChannels = (list: Conversation[], manual: boolean) => sortManual(list, manual, byChannelOrder)

/** 这份列表手动排过没有（随便哪个会话有位置） */
export const isManuallyOrdered = (list: Conversation[]) => list.some((c) => c.recentPosition != null)

/** 手机聊天列表顶上的筛选：全部 / 有未读的 / 小群 */
export type ChatFilter = 'all' | 'unread' | 'mention' | 'group'
export const CHAT_FILTERS: Record<ChatFilter, (c: Conversation) => boolean> = {
  all: () => true,
  unread: (c) => c.unreadCount > 0,
  // 有人 @我（或 @所有人）还没看的
  mention: (c) => c.mentionCount > 0,
  group: (c) => c.type === 'group',
}

/** 负责人和公司管理员（自己也在团队里）能建频道 */
export const canCreateChannel = (team: Team, meRole: string | undefined) =>
  team.role === 'admin' || (team.role !== null && meRole === 'superadmin')

/**
 * 能不能管这个频道（改名字说明、删除；私密频道还有加人、移人），和服务器的规则一样：
 * 「综合」和老的标准频道归团队负责人（和在团队里的公司管理员）；选人的频道只归建它的人，
 * 别的负责人被拉进来也只是普通成员。建的人已经不在频道里了，频道里的负责人接手
 */
export const canManageChannel = (c: Conversation, team: Team | undefined, me: { id: string; role: string } | undefined) => {
  // 不在频道里（只在它的工作组里）的人管不了，是团队负责人也一样
  if (c.type !== 'channel' || !me || !c.memberIds.includes(me.id)) return false
  const leader = !!team && team.id === c.teamId && canCreateChannel(team, me.role)
  if (c.isDefault || !c.isPrivate) return leader
  if (c.createdBy === me.id) return true
  const creatorGone = !c.createdBy || !c.memberIds.includes(c.createdBy)
  return creatorGone && leader
}

/**
 * 公告模式（只有负责人能发）挡不挡我在这里发消息，和服务器一样：团队负责人和能管频道的人（频道主）能发。
 * 只管频道本身那一页，话题和工作组不跟（老板在频道里发公告，大家在话题、工作组里各自发）
 */
export const announcementBlocks = (
  c: Conversation,
  team: Team | undefined,
  me: { id: string; role: string } | undefined,
) => {
  if (c.type !== 'channel' || c.parentId || c.postPolicy !== 'leaders' || !me) return false
  const leader = !!team && team.id === c.teamId && canCreateChannel(team, me.role)
  return !leader && !canManageChannel(c, team, me)
}

/** 话题或工作组里再开的子话题（ADR-0037）：上一级不是频道 */
export const isSubtopic = (c: Pick<Conversation, 'parentId' | 'channelId'>) => !!c.parentId && !!c.channelId && c.channelId !== c.parentId

/**
 * 能不能管这个话题（改名、换图标、关闭、删除）：开它的人，或者能管所属频道的人。和服务器一样。
 * 工作组只归频道主（能管所属频道的人）：开它的人把频道转让出去以后就是普通成员。
 * 子话题：开它的人，或者能管上一级的人；parent 是上一级的话题、工作组，root 是最上面的频道
 */
export const canManageTopic = (
  topic: Conversation,
  parent: Conversation | undefined,
  team: Team | undefined,
  me: { id: string; role: string } | undefined,
  root?: Conversation,
): boolean =>
  !!me &&
  ((!topic.workgroup && topic.createdBy === me.id) ||
    (!!parent && (isSubtopic(topic) ? canManageTopic(parent, root, team, me) : canManageChannel(parent, team, me))))

/**
 * 能不能在这个频道里开工作组（ADR-0035）：只有选人的频道，只有频道主。
 * 「综合」和老的标准频道归所有负责人，没有一个频道主，不能开
 */
export const canOpenWorkgroup = (
  channel: Conversation,
  team: Team | undefined,
  me: { id: string; role: string } | undefined,
) =>
  channel.type === 'channel' && !channel.parentId && channel.isPrivate && !channel.isDefault && canManageChannel(channel, team, me)

/** 能不能在这个频道里开话题：频道设成「只有管理频道的人」时要能管它，不然频道里的人都能 */
export const canOpenTopic = (
  channel: Conversation,
  team: Team | undefined,
  me: { id: string; role: string } | undefined,
) => channel.type === 'channel' && !channel.parentId && (channel.topicPolicy !== 'managers' || canManageChannel(channel, team, me))

/**
 * 能不能在这个话题、工作组里开子话题：工作组里的人都能；话题跟频道「谁能开话题」的设置。
 * 关闭了的只有能管它的人能；子话题里不能再开（只多一层）
 */
export const canOpenSubtopic = (
  topic: Conversation,
  channel: Conversation | undefined,
  team: Team | undefined,
  me: { id: string; role: string } | undefined,
) =>
  !!topic.parentId &&
  !!topic.channelId &&
  !isSubtopic(topic) &&
  (!topic.closed || canManageTopic(topic, channel, team, me)) &&
  (!!topic.workgroup || (!!channel && canOpenTopic(channel, team, me)))

/**
 * 我不在、但在它的工作组里的频道（工作组能拉团队里的任何人，ADR-0035）：左栏里只当一行标题，点不开，下面挂着我的工作组。
 * 频道本身服务器不会给，这里照工作组上写的 id 和名字拼一个，memberIds 是空的（所以什么都管不了）。按名字排
 */
export const outsideChannels = (all: Conversation[]): Conversation[] => {
  const known = new Set(all.map((c) => c.id))
  const found = new Map<string, Conversation>()
  for (const w of all) {
    if (!w.workgroup || !w.parentId || known.has(w.parentId) || found.has(w.parentId)) continue
    found.set(w.parentId, {
      ...w, id: w.parentId, name: w.parentName ?? '', parentId: null, parentName: null, workgroup: false, createdBy: null, memberIds: [],
      topic: null, topicIcon: null, iconUrl: null, unreadCount: 0, mentionCount: 0, pinned: false,
    })
  }
  return [...found.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
}

/** 频道下面的全部：话题、工作组和它们的子话题（收起频道时未读数加在一起） */
export const allUnder = (all: Conversation[], channelId: string) =>
  all.filter((c) => c.parentId === channelId || c.channelId === channelId)

/** 这个话题、工作组的未读，加上它的子话题的：在「话题」名单里一行写一个数 */
export const unreadWithSubs = (all: Conversation[], topic: Conversation) =>
  topic.unreadCount + allUnder(all, topic.id).reduce((n, x) => n + x.unreadCount, 0)

/** 一个频道下面的话题（或者一个话题、工作组下面的子话题）：自己拖着排过就按排的（新开的、没位置的在最上面），没排过最近有消息的在前 */
export const topicsOf = (all: Conversation[], channelId: string) => {
  const list = all.filter((c) => c.parentId === channelId)
  return sortManual(list, isManuallyOrdered(list), byRecent)
}
