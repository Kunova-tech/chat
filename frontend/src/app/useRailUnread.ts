// 左栏的未读数：「聊天」一个，每个团队一个。规则和桌面版任务栏角标一样（totalUnread：设成「不通知」的不算）
import { useQueries } from '@tanstack/react-query'
import { api } from '../api/client'
import { chatsKey, conversationsKey } from '../api/conversations'
import type { Conversation, Team } from '../api/types'
import { totalUnread } from '../desktop/unread'

export interface RailUnread {
  chats: number
  /** 团队 id -> 这个团队所有频道的未读数 */
  teams: Record<string, number>
}

/** 和侧栏、桌面角标用同一份缓存（同一个 queryKey），推送来了会跟着更新；网页版也要显示，所以不看是不是桌面版 */
export function useRailUnread(teams: Team[]): RailUnread {
  const lists = useQueries({
    queries: [
      { queryKey: chatsKey, queryFn: () => api<Conversation[]>('/api/chats') },
      ...teams.map((team) => ({
        queryKey: conversationsKey(team.id),
        queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
      })),
    ],
  })
  const byTeam: Record<string, number> = {}
  teams.forEach((team, i) => {
    byTeam[team.id] = totalUnread([lists[i + 1]?.data])
  })
  return { chats: totalUnread([lists[0]?.data]), teams: byTeam }
}
