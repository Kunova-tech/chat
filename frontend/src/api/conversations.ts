import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api, del, patch, post, put } from './client'
import type { Conversation, LinkPreview, Message, MessagePage, NotifyLevel, PinnedMessage, PostPolicy, TopicPolicy, WorkCard } from './types'

export const conversationsKey = (teamId: string) => ['teams', teamId, 'conversations'] as const
/** 我所在的私聊和小群（不属于任何团队） */
export const chatsKey = ['chats'] as const
export const presenceKey = ['presence'] as const

/** 会话放在哪份列表缓存里：频道在团队的列表里，私聊和小群在聊天列表里 */
export const listKeyOf = (teamId: string | null) => (teamId ? conversationsKey(teamId) : chatsKey)

/** 下面那一组的手动顺序存在哪：聊天的「最近」，或者一个团队的「频道」 */
const listOrderPath = (teamId: string | null) => (teamId ? `/api/teams/${teamId}/channel-order` : '/api/chats/recent-order')

/** 下面那一组照这个顺序手动排（从上到下的 id）；列表里置顶的会被取消置顶 */
export const saveListOrder = (teamId: string | null, ids: string[]) => put<void>(listOrderPath(teamId), { ids })

/** 下面那一组回到默认顺序（「最近」按时间，「频道」默认频道在前、其余按名字） */
export const clearListOrder = (teamId: string | null) => del(listOrderPath(teamId))

/** 照这份顺序改缓存：列表里的编成 1..n（顺便取消置顶），这份列表里别的清空；空数组就是回到默认顺序。话题有自己的顺序，不动 */
export function applyListOrder(client: QueryClient, teamId: string | null, ids: string[]) {
  client.setQueryData<Conversation[]>(listKeyOf(teamId), (list) =>
    list?.map((c) => {
      if (c.parentId) return c
      const i = ids.indexOf(c.id)
      if (i >= 0) return { ...c, pinned: false, pinPosition: null, recentPosition: i + 1 }
      return c.recentPosition == null ? c : { ...c, recentPosition: null }
    }),
  )
}

/** 自己看这个频道的话题照这个顺序排（从上到下的 id） */
export const saveTopicOrder = (channelId: string, ids: string[]) => put<void>(`/api/conversations/${channelId}/topic-order`, { ids })

/** 照这份顺序改缓存：这个频道的话题里，列表里的编成 1..n，别的清空 */
export function applyTopicOrder(client: QueryClient, channelId: string, ids: string[]) {
  for (const [key, list] of conversationLists(client)) {
    if (!list?.some((c) => c.parentId === channelId)) continue
    client.setQueryData<Conversation[]>(
      key,
      list.map((c) => {
        if (c.parentId !== channelId) return c
        const i = ids.indexOf(c.id)
        if (i >= 0) return { ...c, recentPosition: i + 1 }
        return c.recentPosition == null ? c : { ...c, recentPosition: null }
      }),
    )
  }
}

/** 会话在站内的地址：频道 /t/{团队}/c/{会话}，聊天 /chat/c/{会话} */
export const conversationPath = (c: Pick<Conversation, 'id' | 'teamId'>) =>
  c.teamId ? `/t/${c.teamId}/c/${c.id}` : `/chat/c/${c.id}`

/** 某个地方（团队或聊天）的会话列表。teamId 是 null 时是聊天 */
export function useConversationList(teamId: string | null) {
  const client = useQueryClient()
  return useQuery({ queryKey: listKeyOf(teamId), queryFn: () => fetchList(client, teamId) })
}

/** 会话列表的查询（和 useConversationList 同一个），提前拉的时候用 */
export const conversationListQuery = (client: QueryClient, teamId: string | null) => ({
  queryKey: listKeyOf(teamId),
  queryFn: () => fetchList(client, teamId),
})

const fetchList = async (client: QueryClient, teamId: string | null) => {
  const fetched = await api<Conversation[]>(teamId ? `/api/teams/${teamId}/conversations` : '/api/chats')
  return keepNewerMessages(fetched, client.getQueryData<Conversation[]>(listKeyOf(teamId)))
}

/** 我所有聊天里有哪些人（去重、排好、逗号连起来） */
const memberKey = (list: Conversation[]) => [...new Set(list.flatMap((c) => c.memberIds))].sort().join(',')

/**
 * 我所有聊天里出现过的人的 id。只关心「有哪些人」时用它：聊天列表别的变化（新消息、未读数、拖着排序）不会让用它的组件重画
 * （聊天列表每一行都要查人名，以前每一行都跟着整个列表重画）。
 * 只读缓存、不自己拉：每一行挂上来时都会用到它，以前一行一挂上（比如从置顶拖到「最近」）就把整个列表重拉一次，
 * 这次拉的回来得比「取消置顶」的请求早，带着旧的「还在置顶」盖掉刚改好的列表，那一帧它跳回置顶（「跳闪一下」）
 */
export function useChatMemberIds(): string[] {
  const client = useQueryClient()
  const key = useQuery({ queryKey: listKeyOf(null), queryFn: () => fetchList(client, null), select: memberKey, refetchOnMount: false }).data
  return useMemo(() => (key ? key.split(',') : []), [key])
}

/**
 * 拉到的列表可能比缓存旧：别人新开聊天找我时，请求在「建好聊天」和「第一条消息」之间到了服务器，
 * 回来时推送已经把第一条消息记进缓存了。这时最新消息那几项用缓存里的，不退回「没有消息」（不然按时间排时它落到最下面）
 */
export function keepNewerMessages(fetched: Conversation[], cached: Conversation[] | undefined): Conversation[] {
  if (!cached) return fetched
  const byId = new Map(cached.map((c) => [c.id, c]))
  return fetched.map((c) => {
    const old = byId.get(c.id)
    if (!old || old.lastSeq <= c.lastSeq) return c
    return {
      ...c,
      lastSeq: old.lastSeq,
      lastMessageAt: old.lastMessageAt,
      lastMessage: old.lastMessage,
      lastReadSeq: Math.max(c.lastReadSeq, old.lastReadSeq),
      unreadCount: old.unreadCount,
      mentionCount: old.mentionCount,
    }
  })
}

export const useConversations = (teamId: string) => useConversationList(teamId)

/**
 * 一个人的在线状态：在线（绿勾）、离开和马上回来（黄色小钟）、忙碌（红）、请勿打扰（红底白横）、不在线（灰）。
 * 忙碌、请勿打扰、马上回来是他自己设的（像 Teams），离开可能是自己设的，也可能是没人在用自动变的
 */
export type PresenceStatus = 'online' | 'away' | 'busy' | 'dnd' | 'brb' | 'offline'
/** 自己设的状态：auto 是按有没有在用自动算（在线 / 离开），away 是「显示为离开」，offline 是「显示为离线」 */
export type PresenceChoice = 'auto' | 'busy' | 'dnd' | 'brb' | 'away' | 'offline'
export const PRESENCE_CHOICES: PresenceChoice[] = ['auto', 'busy', 'dnd', 'brb', 'away', 'offline']
export const myPresenceKey = ['me', 'presence'] as const

/** 我自己设的状态。别的设备上改了，推送 presence.chosen 时更新 */
export function useMyPresence() {
  return useQuery({
    queryKey: myPresenceKey,
    queryFn: () => api<{ status: PresenceChoice }>('/api/me/presence').then((r) => r.status),
  })
}

/** 设自己的状态：菜单上马上换，失败了换回去 */
export function useSetMyPresence() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (status: PresenceChoice) => put<{ status: PresenceChoice }>('/api/me/presence', { status }).then((r) => r.status),
    onMutate: (status) => {
      const old = client.getQueryData<PresenceChoice>(myPresenceKey)
      client.setQueryData(myPresenceKey, status)
      return { old }
    },
    onError: (_error, _status, context) => client.setQueryData(myPresenceKey, context?.old),
    onSuccess: (status) => client.setQueryData(myPresenceKey, status),
  })
}

/** 自己头像角上显示的状态：自动的时候我正在用，就是在线 */
export const shownStatusOf = (choice: PresenceChoice | undefined): PresenceStatus =>
  !choice || choice === 'auto' ? 'online' : choice
/** 在线同事 id → 状态。不在线的人不在里面 */
export type PresenceMap = Partial<Record<string, Exclude<PresenceStatus, 'offline'>>>

const fetchPresence = () => api<PresenceMap>('/api/presence/status')

/** 全公司在线的同事各自的状态（离开的也在里面）。推送 presence.changed 时更新，重连后重新拉 */
export function usePresence() {
  return useQuery({ queryKey: presenceKey, queryFn: fetchPresence })
}

/** 从状态表里查一个人，没查到（或还没拉到）就当不在线 */
export const statusOf = (presence: PresenceMap | undefined, userId: string | undefined): PresenceStatus =>
  (userId !== undefined && presence?.[userId]) || 'offline'

/** 某一个人的状态：别人变了不会让这里重新渲染 */
export function usePresenceOf(userId: string | undefined): PresenceStatus {
  const { data } = useQuery({ queryKey: presenceKey, queryFn: fetchPresence, select: (p) => statusOf(p, userId) })
  return data ?? 'offline'
}

/** 全公司同事各自最后在线的时间（用户 id → 时间，没记过的不在里面）。成员名单用，一次拉完，不一个个问 */
export const allLastSeenKey = ['presence', 'allLastSeen'] as const

/** 自己设了状态的人（「显示为离线」看着和真的离线一样）还在不在用，没有事件说，所以看着的时候隔一会儿问一次 */
const LAST_SEEN_POLL_MS = 30_000

export function useAllLastSeen(enabled: boolean) {
  return useQuery({ queryKey: allLastSeenKey, queryFn: () => api<Record<string, string>>('/api/presence/last-seen'), enabled, refetchInterval: LAST_SEEN_POLL_MS })
}

export const lastSeenKey = (userId: string) => ['presence', 'lastSeen', userId] as const

/**
 * 某个同事最后在线的时间（资料卡上「最后在线 5 分钟前」）。没记过是 null。
 * 只在他不是在线时查；他的状态变了（presence.changed）这里会重新拉
 */
export function useLastSeen(userId: string, enabled: boolean) {
  return useQuery({
    queryKey: lastSeenKey(userId),
    queryFn: () => api<{ lastSeenAt: string | null }>(`/api/presence/${userId}/last-seen`).then((r) => r.lastSeenAt),
    enabled,
    refetchInterval: LAST_SEEN_POLL_MS,
  })
}

/** 所有会话列表的缓存（聊天和每个团队的） */
export function conversationLists(client: QueryClient) {
  return client.getQueriesData<Conversation[]>({
    predicate: (q) => q.queryKey[0] === 'chats' || (q.queryKey[0] === 'teams' && q.queryKey[2] === 'conversations'),
  })
}

/** 把一个会话放进（或更新到）它所在的列表缓存里 */
export function upsertConversation(client: QueryClient, conversation: Conversation) {
  client.setQueryData<Conversation[]>(listKeyOf(conversation.teamId), (list) => {
    if (!list) return list
    const old = list.find((c) => c.id === conversation.id)
    const rest = list.filter((c) => c.id !== conversation.id)
    // 推送可能比刚拉到的列表旧（新聊天的第一条消息先到、引起重新拉取，建聊天的推送后到）：最新消息只往前走，不退回去
    if (old && old.lastSeq > conversation.lastSeq) {
      return [
        ...rest,
        { ...conversation, lastSeq: old.lastSeq, lastMessageAt: old.lastMessageAt, lastMessage: old.lastMessage },
      ]
    }
    return [...rest, conversation]
  })
}

/** 按 id 修改缓存里的某个会话（不知道在哪份列表里时都找一遍） */
export function patchConversation(
  client: QueryClient,
  conversationId: string,
  change: (c: Conversation) => Conversation,
) {
  for (const [key, list] of conversationLists(client)) {
    if (!list?.some((c) => c.id === conversationId)) continue
    client.setQueryData<Conversation[]>(key, list.map((c) => (c.id === conversationId ? change(c) : c)))
  }
}

/** 从所有列表里拿掉一个会话 */
export function dropConversation(client: QueryClient, conversationId: string) {
  for (const [key, list] of conversationLists(client)) {
    if (list?.some((c) => c.id === conversationId)) client.setQueryData(key, list.filter((c) => c.id !== conversationId))
  }
}

export function findConversation(client: QueryClient, conversationId: string): Conversation | undefined {
  for (const [, list] of conversationLists(client)) {
    const found = list?.find((c) => c.id === conversationId)
    if (found) return found
  }
  return undefined
}

export function useConversationMutation<T>(fn: (input: T) => Promise<Conversation>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (conversation) => upsertConversation(client, conversation),
  })
}

export interface NewChannel {
  name: string
  topic?: string
  /** false 是标准频道（团队全员）；true 是私密频道，只有自己和 memberIds 里的人 */
  isPrivate: boolean
  memberIds?: string[]
  /** 频道图标：一个表情（图片建好以后再传） */
  icon?: string | null
}

export function useCreateChannel(teamId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: NewChannel) => post<Conversation>(`/api/teams/${teamId}/channels`, input),
    onSuccess: (conversation) => {
      upsertConversation(client, conversation)
      // 选的人里可能有不在团队的，一起进了团队：成员名单重新拉
      void client.invalidateQueries({ queryKey: ['teams', teamId, 'members'] })
    },
  })
}

/**
 * 把人移出频道（建立人、团队负责人、管理员）。在默认频道里移人就是移出团队，团队成员名单也重新拉。
 * 频道成员由推送 conversation.members 更新，这里先改掉缓存
 */
/** 转让频道主（现在管这个频道的人）：交给频道里的另一个人管，自己变回普通成员 */
export const useTransferChannel = (conversationId: string) =>
  useConversationMutation((userId: string) => put<Conversation>(`/api/conversations/${conversationId}/owner`, { userId }))

/** 往频道里加人（不在团队的一起进团队）：返回新的频道，名单里有了他们；团队成员名单重新拉 */
export function useAddChannelMembers(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (userIds: string[]) => post<Conversation>(`/api/conversations/${conversationId}/members`, { userIds }),
    onSuccess: (c) => {
      upsertConversation(client, c)
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'teams' && q.queryKey[2] === 'members' })
      void client.invalidateQueries({ queryKey: ['admin', 'teams'] })
    },
  })
}

export function useRemoveChannelMember(conversationId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => del<void>(`/api/conversations/${conversationId}/members/${userId}`),
    onSuccess: (_, userId) => {
      patchConversation(client, conversationId, (c) => ({ ...c, memberIds: c.memberIds.filter((id) => id !== userId) }))
      void client.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'teams' && q.queryKey[2] === 'members' })
      void client.invalidateQueries({ queryKey: ['admin', 'teams'] })
    },
  })
}

/**
 * 删频道（连消息、文件一起），默认频道删不了。onGone 先跑（离开这个会话的页面），再从列表里拿掉：
 * 先拿掉的话会话页没了，弹窗跟着卸载，弹窗自己的回调就不会再跑，页面会停在「打不开这个会话」
 */
export function useDeleteChannel(onGone: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (conversationId: string) => del<void>(`/api/conversations/${conversationId}`),
    onSuccess: (_, conversationId) => {
      onGone()
      dropConversation(client, conversationId)
    },
  })
}

/** 退出私密频道或小群。onGone 先跑（离开这个会话的页面），再从列表里拿掉，理由同 useDeleteChannel */
export function useLeaveConversation(onGone: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (conversationId: string) => post<void>(`/api/conversations/${conversationId}/leave`),
    onSuccess: (_, conversationId) => {
      onGone()
      dropConversation(client, conversationId)
    },
  })
}

/** 一个别人读到哪：在职的其他成员都有（已读回执人人都有，没有开关） */
export interface ReadEntry {
  userId: string
  lastReadSeq: number
}

export const readsKey = (conversationId: string) => ['reads', conversationId] as const

/** 一条消息谁读了、几点读的。readAt 为空：记时间的功能上线前读的，不知道几点 */
export interface MessageRead {
  userId: string
  readAt: string | null
}

/**
 * 这条消息谁几点读的（人 → 时间，不知道时间的不在里面）。读过的时间不会再变，只有又多了人读（readers 变了）才重新拉，
 * 拉的这会儿先用着原来的
 */
export function useReadTimes(messageId: string, readers: number) {
  const { data } = useQuery({
    queryKey: ['readTimes', messageId, readers],
    queryFn: async () => {
      const { reads } = await api<{ reads: MessageRead[] }>(`/api/messages/${messageId}/reads`)
      return new Map(reads.flatMap((r) => (r.readAt ? [[r.userId, r.readAt] as const] : [])))
    },
    enabled: readers > 0,
    staleTime: Infinity,
    placeholderData: (previous, query) => (query?.queryKey[1] === messageId ? previous : undefined),
  })
  return data
}

/** 正在拉「读到哪」的会话：拉的这会儿推来的（人 → 位置）先记在这里 */
const readsArriving = new Map<string, Map<string, number>>()

/** 别人读到哪（私聊、小群、频道、话题）：在职的其他成员都有 */
export function useReads(conversationId: string) {
  return useQuery({
    queryKey: readsKey(conversationId),
    queryFn: async () => {
      const arrived = new Map<string, number>()
      readsArriving.set(conversationId, arrived)
      try {
        const { reads } = await api<{ reads: ReadEntry[] }>(`/api/conversations/${conversationId}/reads`)
        // 拉的这会儿正好有人读了：推送先到，这份名单却是他读之前算的。不合起来「已读」就没了，要等下次再拉才出来
        return [...arrived].reduce((list, [userId, seq]) => withRead(list, userId, seq), reads)
      } finally {
        if (readsArriving.get(conversationId) === arrived) readsArriving.delete(conversationId)
      }
    },
    staleTime: 60_000,
  })
}

/** 这个人读到了 lastReadSeq：只取大的（晚到的旧事件不会往回退） */
function withRead(list: ReadEntry[], userId: string, lastReadSeq: number): ReadEntry[] {
  const known = list.find((r) => r.userId === userId)
  if (!known) return [...list, { userId, lastReadSeq }]
  if (known.lastReadSeq >= lastReadSeq) return list
  return list.map((r) => (r.userId === userId ? { userId, lastReadSeq } : r))
}

/** 收到 read.receipt：把这个人读到的位置合进缓存。没拉过的会话不写，打开时会去拉；正在拉的，拉完再合（见 useReads） */
export function mergeRead(client: QueryClient, conversationId: string, userId: string, lastReadSeq: number) {
  const queryKey = readsKey(conversationId)
  const arrived = readsArriving.get(conversationId)
  arrived?.set(userId, Math.max(arrived.get(userId) ?? 0, lastReadSeq))
  const outdated = client.getQueryState(queryKey)?.isInvalidated
  client.setQueryData<ReadEntry[]>(queryKey, (list) => list && withRead(list, userId, lastReadSeq))
  // 断过线、说好了下次打开要重新拉的：写进去一个人的位置，整份名单就被当成新的了。再标一次，
  // 不然断线那会儿别人读了的一直不出来
  if (outdated) void client.invalidateQueries({ queryKey, exact: true, refetchType: 'none' })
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
  /** 发贴纸：body 要是空的，不能带附件 */
  stickerId?: string
  /** 正文里有网址时带不带卡片，不写就是带（输入框里点了 × 就是 false） */
  linkPreview?: boolean
  /** 引用文件里的一个位置：第几页，或者哪张工作表的哪一格。要和字或附件一起发 */
  fileQuote?: { attachmentId: string; version?: number; page?: number; sheet?: string; cell?: string }
  /** 「问 Head」带着的那项工作，规矩和 fileQuote 一样 */
  workCard?: WorkCard
  /** 「原图」：图片、视频的原片一直留着；不写就是压缩版做好 7 天后只留压缩版（ADR-0045） */
  keepOriginals?: boolean
}

/** 输入框里贴了网址：服务器去抓网页，拿到了是卡片，拿不到是 null（204） */
export const fetchLinkPreview = async (url: string): Promise<LinkPreview | null> =>
  (await api<LinkPreview | undefined>(`/api/link-previews?url=${encodeURIComponent(url)}`)) ?? null

export const sendMessage = (conversationId: string, clientMsgId: string, message: Outgoing) =>
  post<Message>(`/api/conversations/${conversationId}/messages`, { clientMsgId, ...message })

export const editMessage = (messageId: string, change: Omit<Outgoing, 'replyToId' | 'fileQuote' | 'workCard'>) =>
  patch<Message>(`/api/messages/${messageId}`, change)

export const recallMessage = (messageId: string) => del<Message>(`/api/messages/${messageId}`)

/** 一条消息的一版正文。writtenAt：这一版写下的时间（原文是发送时间，之后是那次编辑的时间） */
export interface EditVersion {
  body: string
  writtenAt: string
}

/** 编辑记录：versions 第一个是现在的内容，越往后越早；complete 为 false 时最早的版本没存（功能上线前改的） */
export interface EditHistory {
  messageId: string
  versions: EditVersion[]
  complete: boolean
}

/** 编辑记录：消息每次改了（updatedSeq 变了）重新拉 */
export function useEditHistory(message: Message, enabled: boolean) {
  return useQuery({
    queryKey: ['edits', message.id, message.updatedSeq],
    queryFn: () => api<EditHistory>(`/api/messages/${message.id}/edits`),
    enabled,
    retry: false,
  })
}

/** 只对自己删除几条消息（同一个会话里，最多 100 条）：别人照常看得到 */
export const hideMessages = (messageIds: string[]) => post<void>('/api/messages/hide', { messageIds })

/** 清空聊天记录（只对自己，只有私聊和小群）：清到 upToSeq（已经同步到的位置），返回清空到的位置 */
export const clearConversation = (conversationId: string, upToSeq: number) =>
  post<{ clearedSeq: number }>(`/api/conversations/${conversationId}/clear`, { upToSeq })

/** 删除聊天（只对自己，私聊和小群）：清空到 upToSeq，并从自己的列表里拿掉，有人再发消息时回来 */
export const removeConversation = (conversationId: string, upToSeq: number) =>
  post<void>(`/api/conversations/${conversationId}/remove`, { upToSeq })

export const addReaction = (messageId: string, emoji: string) =>
  post<Message>(`/api/messages/${messageId}/reactions`, { emoji })

export const removeReaction = (messageId: string, emoji: string) =>
  del<Message>(`/api/messages/${messageId}/reactions?emoji=${encodeURIComponent(emoji)}`)

export const setNotifyLevel = (conversationId: string, level: NotifyLevel) =>
  put<Conversation>(`/api/conversations/${conversationId}/notifications`, { level })

/** 置顶或取消置顶。afterId：放在这个已置顶会话的后面；不写是放最上面 */
export const pinConversation = (conversationId: string, pinned: boolean, afterId?: string | null) =>
  put<Conversation>(`/api/conversations/${conversationId}/pin`, afterId ? { pinned, afterId } : { pinned })

/** 频道改了哪些就只带哪些（老频道名超过 64 字时，只改说明不会被名字挡住）。topic 是 null 是清空说明 */
export interface ChannelChange {
  name?: string
  topic?: string | null
  postPolicy?: PostPolicy
  /** 频道：谁能开话题 */
  topicPolicy?: TopicPolicy
  /** 频道和话题的表情图标（一个表情，null 是去掉）；话题还能关闭 */
  icon?: string | null
  closed?: boolean
}

/** 在频道下面开话题，返回话题（也是一个会话）。频道里的人都会收到 conversation.added */
export function useCreateTopic(channelId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; icon: string | null }) =>
      post<Conversation>(`/api/conversations/${channelId}/topics`, input.icon ? input : { name: input.name }),
    onSuccess: (topic) => upsertConversation(client, topic),
  })
}

/** 频道主在选人的频道里开工作组，memberIds 是除了自己还拉谁（得是频道里的人）。选进来的人收到 conversation.added */
export function useCreateWorkgroup(channelId: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; icon: string | null; memberIds: string[] }) =>
      post<Conversation>(`/api/conversations/${channelId}/workgroups`, input.icon ? input : { name: input.name, memberIds: input.memberIds }),
    onSuccess: (workgroup) => upsertConversation(client, workgroup),
  })
}

/** 负责人改频道的名字、说明、公告模式 */
export const updateChannel = (conversationId: string, change: ChannelChange) =>
  patch<Conversation>(`/api/conversations/${conversationId}`, change)

/** 上传频道或话题的图片图标（浏览器里已经裁好的正方形 JPEG），返回新图标的地址 */
export function uploadConversationIcon(conversationId: string, blob: Blob) {
  const form = new FormData()
  form.append('file', blob, 'icon.jpg')
  return api<{ iconUrl: string }>(`/api/conversations/${conversationId}/icon`, { method: 'PUT', body: form })
}

/** 删掉频道或话题的图片图标（有表情就显示表情，没有就是 #） */
export const deleteConversationIcon = (conversationId: string) => del<void>(`/api/conversations/${conversationId}/icon`)

/** 我读到第几条。late 是当时没报上、后来补报的：这期间在别的设备上点过「标为未读」的话，服务器不会因为它又变成已读 */
export const markRead = (conversationId: string, seq: number, late = false) =>
  post<void>(`/api/conversations/${conversationId}/read`, late ? { seq, late } : { seq })

/** 标为未读：我读到的位置退回这条消息之前（只影响自己，服务器给我的设备推 read.updated） */
export const markUnread = (conversationId: string, messageId: string) =>
  post<void>(`/api/conversations/${conversationId}/unread`, { messageId })

/** 转发到 1–10 个会话：要么全发要么都不发 */
/** attachmentId：只转这条消息里的这一张图（看大图时转发），不带正文 */
/** batchId：同一次转发重试时用同一个，服务器已经发成的不再发一遍 */
export const forwardMessage = (messageId: string, conversationIds: string[], batchId: string, attachmentId?: string) =>
  post<{ messages: Message[] }>(`/api/messages/${messageId}/forward`, { conversationIds, batchId, ...(attachmentId ? { attachmentId } : {}) })

export const pinMessage = (messageId: string) => api<void>(`/api/messages/${messageId}/pin`, { method: 'PUT' })

export const unpinMessage = (messageId: string) => del(`/api/messages/${messageId}/pin`)

/** 单个会话（带 pinnedMessages）。置顶横幅用，会话列表里没有置顶消息 */
export const conversationKey = (conversationId: string) => ['conversation', conversationId] as const

const NO_PINS: PinnedMessage[] = []

/**
 * 会话顶部的置顶消息，最新置顶的在前。enabled 为 false 时只读缓存、不发请求
 * （每条消息的菜单要知道自己置顶了没有，但只由顶部横幅去拉）。收到 conversation.pins 时直接写进缓存
 */
export function usePinnedMessages(conversationId: string, enabled: boolean): PinnedMessage[] {
  const { data } = useQuery({
    queryKey: conversationKey(conversationId),
    queryFn: () => api<Conversation>(`/api/conversations/${conversationId}`),
    enabled,
    select: (c) => c.pinnedMessages ?? NO_PINS,
  })
  return data ?? NO_PINS
}
