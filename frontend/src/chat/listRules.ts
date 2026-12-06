import type { Conversation, Team } from '../api/types'

/** 最近有消息的在前 */
export const byRecent = (a: Conversation, b: Conversation) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '')

/** 频道的顺序：默认频道在最前，其余按名字 */
export const byChannelOrder = (a: Conversation, b: Conversation) =>
  Number(b.isDefault) - Number(a.isDefault) || (a.name ?? '').localeCompare(b.name ?? '')

/** 手机聊天列表顶上的筛选：全部 / 有未读的 / 小群 */
export type ChatFilter = 'all' | 'unread' | 'group'
export const CHAT_FILTERS: Record<ChatFilter, (c: Conversation) => boolean> = {
  all: () => true,
  unread: (c) => c.unreadCount > 0,
  group: (c) => c.type === 'group',
}

/** 负责人和公司管理员（自己也在团队里）能建频道；成员只能浏览和加入公开频道 */
export const canCreateChannel = (team: Team, meRole: string | undefined) =>
  team.role === 'admin' || (team.role !== null && meRole === 'superadmin')
