// 聊天：私聊和小群，不属于任何团队，全公司的在职同事都能开
import { api, del, post, put } from './client'
import { useConversationList, useConversationMutation } from './conversations'
import type { Conversation } from './types'

/** 我所在的私聊和小群 */
export const useChats = () => useConversationList(null)

/** 开私聊（选 1 人）或小群（选 2–8 人）；同一组人已经有会话就直接回那个 */
export const useOpenChat = () =>
  useConversationMutation(null, (userIds: string[]) => post<Conversation>('/api/chats', { userIds }))

/** 改小群的名字；null 或空白是清除，回到用成员名字 */
export const renameChat = (id: string, name: string | null) =>
  put<Conversation>(`/api/chats/${id}/name`, { name })

/** 上传小群图标（浏览器里已经裁好的 512×512 JPEG），返回新图标的地址 */
export function uploadGroupIcon(id: string, blob: Blob) {
  const form = new FormData()
  form.append('file', blob, 'icon.jpg')
  return api<{ iconUrl: string }>(`/api/chats/${id}/icon`, { method: 'PUT', body: form })
}

/** 删掉小群图标，变回成员头像拼起来的样子 */
export const deleteGroupIcon = (id: string) => del(`/api/chats/${id}/icon`)
