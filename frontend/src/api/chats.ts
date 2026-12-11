// 聊天：私聊和小群，不属于任何团队，全公司的在职同事都能开
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api, del, patch, post, put } from './client'
import { dropConversation, useConversationList, useConversationMutation } from './conversations'
import type { Conversation, ManagePolicy } from './types'

/** 我所在的私聊和小群 */
export const useChats = () => useConversationList(null)

/** 开私聊（选 1 人）或小群（选 2–8 人）；同一组人已经有会话就直接回那个 */
export const useOpenChat = () =>
  useConversationMutation((userIds: string[]) => post<Conversation>('/api/chats', { userIds }))

/** 新建有名字的群组：总是新建，同样的人也能有好几个群 */
export const useCreateGroup = () =>
  useConversationMutation((input: { name: string; userIds: string[] }) => post<Conversation>('/api/chats/groups', input))

/** 打开「我的笔记」（跟自己聊天，每人一个）：没有就建，以前删除过就放回列表 */
export const useOpenSelf = () => useConversationMutation(() => post<Conversation>('/api/chats/self', undefined))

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

// ---- 群主和管理员 ----

/** 设、取消群管理员（只有群主） */
export const useSetGroupAdmin = (id: string) =>
  useConversationMutation(({ userId, admin }: { userId: string; admin: boolean }) =>
    admin ? put<Conversation>(`/api/chats/${id}/admins/${userId}`, undefined) : del<Conversation>(`/api/chats/${id}/admins/${userId}`),
  )

/** 转让群主（只有群主），自己变成管理员 */
export const useTransferOwner = (id: string) =>
  useConversationMutation((userId: string) => put<Conversation>(`/api/chats/${id}/owner`, { userId }))

/** 锁定、解锁「只有群主和管理员能改群名、图标、拉人」 */
export const useSetManagePolicy = (id: string) =>
  useConversationMutation((managePolicy: ManagePolicy) => patch<Conversation>(`/api/chats/${id}`, { managePolicy }))

/** 解散群（只有群主）：消息、文件一起删。onGone 先跑（离开会话页），再从列表里拿掉，理由同 useDeleteChannel */
export function useDissolveGroup(onGone: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (conversationId: string) => del<void>(`/api/chats/${conversationId}`),
    onSuccess: (_, conversationId) => {
      onGone()
      dropConversation(client, conversationId)
    },
  })
}

/** 群主、管理员是谁，我能做什么（老服务器没有这些字段时当作没人管、谁都能改，和以前一样） */
export function groupRoles(c: Conversation, meId: string) {
  const adminIds = c.adminIds ?? []
  const isOwner = c.ownerId === meId
  const isManager = isOwner || adminIds.includes(meId)
  return {
    ownerId: c.ownerId ?? null,
    adminIds,
    isOwner,
    isManager,
    /** 能改群名、图标、拉人 */
    canEdit: c.managePolicy !== 'admins' || isManager,
  }
}

/**
 * 群主退群时谁接手（和服务器一样：管理员优先，再按进群早晚；服务器还会跳过停用的人，所以只是预估）。
 * memberIds 按进群先后排
 */
export function nextOwnerOf(c: Conversation, meId: string): string | null {
  const others = c.memberIds.filter((id) => id !== meId)
  const admins = c.adminIds ?? []
  return others.find((id) => admins.includes(id)) ?? others[0] ?? null
}
