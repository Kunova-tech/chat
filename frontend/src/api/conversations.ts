import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, del, patch, post, put } from './client'
import type { Conversation, Message, MessagePage, NotifyLevel } from './types'

export const conversationsKey = (teamId: string) => ['teams', teamId, 'conversations'] as const
export const presenceKey = (teamId: string) => ['teams', teamId, 'presence'] as const

export function useConversations(teamId: string) {
  return useQuery({
    queryKey: conversationsKey(teamId),
    queryFn: () => api<Conversation[]>(`/api/teams/${teamId}/conversations`),
  })
}

export function useJoinableChannels(teamId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['teams', teamId, 'channels'],
    queryFn: () => api<Conversation[]>(`/api/teams/${teamId}/channels`),
    enabled,
  })
}

export function usePresence(teamId: string) {
  return useQuery({
    queryKey: presenceKey(teamId),
    queryFn: async () => new Set(await api<string[]>(`/api/teams/${teamId}/presence`)),
  })
}

/** 把一个会话放进（或更新到）团队的会话列表缓存里 */
export function upsertConversation(client: QueryClient, conversation: Conversation) {
  client.setQueryData<Conversation[]>(conversationsKey(conversation.teamId), (list) => {
    if (!list) return list
    const rest = list.filter((c) => c.id !== conversation.id)
    return [...rest, conversation]
  })
}

/** 按 id 修改缓存里的某个会话（不知道在哪个团队时遍历所有团队的列表） */
export function patchConversation(
  client: QueryClient,
  conversationId: string,
  change: (c: Conversation) => Conversation,
) {
  for (const [key, list] of client.getQueriesData<Conversation[]>({ queryKey: ['teams'] })) {
    if (key[2] !== 'conversations' || !list?.some((c) => c.id === conversationId)) continue
    client.setQueryData<Conversation[]>(key, list.map((c) => (c.id === conversationId ? change(c) : c)))
  }
}

export function findConversation(client: QueryClient, conversationId: string): Conversation | undefined {
  for (const [key, list] of client.getQueriesData<Conversation[]>({ queryKey: ['teams'] })) {
    if (key[2] !== 'conversations') continue
    const found = list?.find((c) => c.id === conversationId)
    if (found) return found
  }
  return undefined
}

function useConversationMutation<T>(teamId: string, fn: (input: T) => Promise<Conversation>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (conversation) => {
      upsertConversation(client, conversation)
      void client.invalidateQueries({ queryKey: ['teams', teamId, 'channels'] })
    },
  })
}

export const useCreateChannel = (teamId: string) =>
  useConversationMutation(teamId, (input: { name: string; topic?: string; isPrivate: boolean }) =>
    post<Conversation>(`/api/teams/${teamId}/channels`, input),
  )

export const useOpenDirect = (teamId: string) =>
  useConversationMutation(teamId, (userIds: string[]) => post<Conversation>(`/api/teams/${teamId}/direct`, { userIds }))

export const useJoinChannel = (teamId: string) =>
  useConversationMutation(teamId, (conversationId: string) =>
    post<Conversation>(`/api/conversations/${conversationId}/join`),
  )

export function useLeaveConversation(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (conversationId: string) => post<void>(`/api/conversations/${conversationId}/leave`),
    onSuccess: (_, conversationId) =>
      client.setQueryData<Conversation[]>(conversationsKey(teamId), (list) =>
        list?.filter((c) => c.id !== conversationId),
      ),
  })
}

export const fetchMessages = (conversationId: string, params: { before?: number; after?: number; limit?: number }) => {
  const query = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined) query.set(k, String(v))
  const qs = query.toString()
  return api<MessagePage>(`/api/conversations/${conversationId}/messages${qs ? `?${qs}` : ''}`)
}

export interface Outgoing {
  body: string
  replyToId?: string | null
  mentionIds?: string[]
  mentionsAll?: boolean
  /** 先上传好的附件（uploadFile 返回的 id） */
  attachmentIds?: string[]
}

export const sendMessage = (conversationId: string, clientMsgId: string, message: Outgoing) =>
  post<Message>(`/api/conversations/${conversationId}/messages`, { clientMsgId, ...message })

export const editMessage = (messageId: string, change: Omit<Outgoing, 'replyToId'>) =>
  patch<Message>(`/api/messages/${messageId}`, change)

export const recallMessage = (messageId: string) => del<Message>(`/api/messages/${messageId}`)

export const addReaction = (messageId: string, emoji: string) =>
  post<Message>(`/api/messages/${messageId}/reactions`, { emoji })

export const removeReaction = (messageId: string, emoji: string) =>
  del<Message>(`/api/messages/${messageId}/reactions?emoji=${encodeURIComponent(emoji)}`)

export const setNotifyLevel = (conversationId: string, level: NotifyLevel) =>
  put<Conversation>(`/api/conversations/${conversationId}/notifications`, { level })

export const pinConversation = (conversationId: string, pinned: boolean) =>
  put<Conversation>(`/api/conversations/${conversationId}/pin`, { pinned })

export const markRead = (conversationId: string, seq: number) =>
  post<void>(`/api/conversations/${conversationId}/read`, { seq })
