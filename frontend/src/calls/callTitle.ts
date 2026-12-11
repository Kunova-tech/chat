// 网页通话界面（CallView）和原生通话的小条（NativeCall）都用的：通话所在会话的名字、「03:12」
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import type { Conversation } from '../api/types'
import { conversationTitle, usePeopleMap } from '../chat/names'

/** 通话所在会话的名字（顶上那行）：从已经拉过的会话列表里找，找不到就不写 */
export function useCallTitle(conversationId: string) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const me = useMe().data
  const lists = [
    ...client.getQueriesData<Conversation[]>({ queryKey: ['chats'] }),
    ...client.getQueriesData<Conversation[]>({ queryKey: ['teams'] }),
  ]
  const conversation = lists.flatMap(([, data]) => (Array.isArray(data) ? data : [])).find((c) => c?.id === conversationId)
  const members = usePeopleMap(conversation?.teamId ?? null)
  if (!conversation || !me) return ''
  return conversationTitle(conversation, members, me.id, t)
}

/** 03:12、1:02:03 */
export function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}
