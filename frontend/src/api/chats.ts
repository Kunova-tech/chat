// 聊天：私聊和小群，不属于任何团队，全公司的在职同事都能开
import type { QueryClient } from '@tanstack/react-query'
import { del, post, put } from './client'
import { chatsKey, useConversationList, useConversationMutation } from './conversations'
import type { Conversation } from './types'

/** 我所在的私聊和小群 */
export const useChats = () => useConversationList(null)

/** 开私聊（选 1 人）或小群（选 2–8 人）；同一组人已经有会话就直接回那个 */
export const useOpenChat = () =>
  useConversationMutation(null, (userIds: string[]) => post<Conversation>('/api/chats', { userIds }))

/** 改小群的名字；null 或空白是清除，回到用成员名字 */
export const renameChat = (id: string, name: string | null) =>
  put<Conversation>(`/api/chats/${id}/name`, { name })

/** 「最近」照这个顺序手动排（从上到下的聊天 id）；列表里置顶的会被取消置顶 */
export const saveRecentOrder = (ids: string[]) => put<void>('/api/chats/recent-order', { ids })

/** 「最近」回到按时间排 */
export const clearRecentOrder = () => del('/api/chats/recent-order')

/** 照这份顺序改缓存：列表里的编成 1..n（顺便取消置顶），别的清空；空数组就是回到按时间排 */
export function applyRecentOrder(client: QueryClient, ids: string[]) {
  client.setQueryData<Conversation[]>(chatsKey, (list) =>
    list?.map((c) => {
      const i = ids.indexOf(c.id)
      if (i >= 0) return { ...c, pinned: false, pinPosition: null, recentPosition: i + 1 }
      return c.recentPosition == null ? c : { ...c, recentPosition: null }
    }),
  )
}
