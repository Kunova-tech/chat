import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { api } from '../api/client'
import { conversationsKey, keepNewerMessages, useConversationList } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Conversation } from '../api/types'
import { conversationTitle, usePeopleMap } from '../chat/names'

export interface ConversationChoice {
  id: string
  kind: 'channel' | 'group' | 'dm'
  /** 下拉里显示的名字：频道是「# 名字 · 团队」，话题是「# 频道 › 话题 · 团队」，聊天是对方的名字或群名 */
  label: string
}

/** 我所在的所有频道和聊天（新建事件时挑一个）。和聊天、团队页共用同一份缓存 */
export function useMyConversations() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data
  const teams = useTeams().data ?? []
  const chats = useConversationList(null)
  const people = usePeopleMap(null)
  const channelLists = useQueries({
    queries: teams.map((team) => ({
      queryKey: conversationsKey(team.id),
      queryFn: async () =>
        keepNewerMessages(
          await api<Conversation[]>(`/api/teams/${team.id}/conversations`),
          client.getQueryData<Conversation[]>(conversationsKey(team.id)),
        ),
    })),
  })
  // 列表不大，每次渲染直接算（团队数量不固定，不好放进 useMemo 的依赖里）
  const result: ConversationChoice[] = []
  teams.forEach((team, i) => {
    for (const c of channelLists[i]?.data ?? []) {
      const name = c.parentId ? `${c.parentName ?? ''} › ${c.name ?? ''}` : (c.name ?? '')
      result.push({ id: c.id, kind: 'channel', label: `# ${name} · ${team.name}` })
    }
  })
  for (const c of chats.data ?? []) {
    result.push({ id: c.id, kind: c.type === 'dm' ? 'dm' : 'group', label: conversationTitle(c, people, me?.id ?? '', t) })
  }
  return result
}
