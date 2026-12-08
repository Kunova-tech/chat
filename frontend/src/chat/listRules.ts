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
export type ChatFilter = 'all' | 'unread' | 'group'
export const CHAT_FILTERS: Record<ChatFilter, (c: Conversation) => boolean> = {
  all: () => true,
  unread: (c) => c.unreadCount > 0,
  group: (c) => c.type === 'group',
}

/** 负责人和公司管理员（自己也在团队里）能建频道 */
export const canCreateChannel = (team: Team, meRole: string | undefined) =>
  team.role === 'admin' || (team.role !== null && meRole === 'superadmin')

/**
 * 能不能管这个频道（改名字说明、删除；私密频道还有加人、移人）：团队负责人和在团队里的公司管理员，
 * 私密频道的建立人也行。和服务器的规则一样
 */
export const canManageChannel = (c: Conversation, team: Team | undefined, me: { id: string; role: string } | undefined) =>
  c.type === 'channel' &&
  !!me &&
  ((!!team && team.id === c.teamId && canCreateChannel(team, me.role)) || (c.isPrivate && c.createdBy === me.id))
