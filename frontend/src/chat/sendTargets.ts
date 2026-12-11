import { useQueries } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import { useChats } from '../api/chats'
import { api } from '../api/client'
import { conversationsKey } from '../api/conversations'
import { useTeams } from '../api/teams'
import type { Conversation } from '../api/types'
import { byChannelOrder, byRecent, canCreateChannel } from './listRules'
import { conversationTitle, partnerInactive, usePeopleMap } from './names'

export interface Target {
  conversation: Conversation
  title: string
  /** 频道所在的团队名 */
  place: string | null
}

/** 能往里发东西的聊天和频道（转发、从网盘发到聊天共用）：最近的聊天在前，然后是各团队的频道 */
export function useSendTargets() {
  const { t } = useTranslation()
  const me = useMe().data!
  const chats = useChats()
  const teams = useTeams()
  const chatPeople = usePeopleMap(null)
  const channelLists = useQueries({
    queries: (teams.data ?? []).map((team) => ({
      queryKey: conversationsKey(team.id),
      queryFn: () => api<Conversation[]>(`/api/teams/${team.id}/conversations`),
    })),
  })
  const targets: Target[] = [
    ...[...(chats.data ?? [])]
      .sort(byRecent)
      .filter((c) => !partnerInactive(c, chatPeople, me.id))
      .map((c) => ({ conversation: c, title: conversationTitle(c, chatPeople, me.id, t), place: null })),
    ...(teams.data ?? []).flatMap((team, i) =>
      [...(channelLists[i]?.data ?? [])]
        .sort(byChannelOrder)
        // 公告模式：只有负责人能发
        .filter((c) => c.postPolicy !== 'leaders' || canCreateChannel(team, me.role))
        .map((c) => ({ conversation: c, title: c.name ?? '', place: team.name })),
    ),
  ]
  const loading = chats.isPending || teams.isPending || channelLists.some((q) => q.isPending)
  return { me, chatPeople, targets, loading }
}
