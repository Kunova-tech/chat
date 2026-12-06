// 聊天：私聊和小群，不属于任何团队，全公司的在职同事都能开
import { post } from './client'
import { useConversationList, useConversationMutation } from './conversations'
import type { Conversation } from './types'

/** 我所在的私聊和小群 */
export const useChats = () => useConversationList(null)

/** 开私聊（选 1 人）或小群（选 2–8 人）；同一组人已经有会话就直接回那个 */
export const useOpenChat = () =>
  useConversationMutation(null, (userIds: string[]) => post<Conversation>('/api/chats', { userIds }))
