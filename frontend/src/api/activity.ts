// 动态（通知中心）接口，见 docs/api/openapi.yaml 的 activity 和 docs/superpowers/specs/2026-12-08-activity-feed-design.md
import { useInfiniteQuery, useQuery, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import { api, post } from './client'
import { releasesKey } from './releases'

export type ActivityKind = 'mention' | 'reply' | 'reaction' | 'calendar_invite' | 'team_added' | 'file_shared' | 'file_comment' | 'release'
export type ActivityFilter = 'all' | 'unread' | 'mentions' | 'reactions' | 'invites' | 'teams' | 'updates'

export interface ActivityItem {
  id: string
  kind: ActivityKind
  createdAt: string
  read: boolean
  /** 做这件事的人；管理员把我加进团队时没有 */
  actor: { id: string; displayName: string; avatarUrl: string | null } | null
  /** @、回复、表情：那条消息所在的会话（name 私聊没有，小群可能没有） */
  conversation: { id: string; type: 'channel' | 'group' | 'dm' | 'self'; name: string | null; teamId: string | null } | null
  /** preview 是消息开头，撤回了是空；表情那条是我被点的消息。贴纸消息 sticker 为 true，preview 是它配的 emoji */
  message: {
    id: string
    seq: number
    preview: string
    deleted: boolean
    attachmentCount: number
    voiceMs?: number | null
    /** 圆形视频消息的时长（毫秒），不是圆形视频为 null */
    roundMs?: number | null
    sticker?: boolean
  } | null
  emoji: string | null
  event: { id: string; title: string; startsAt: string; allDay: boolean } | null
  team: { id: string; name: string } | null
  /** 网盘里分享给我的文件或文件夹（file_shared）；评论里提到我的文件（file_comment） */
  file?: { id: string; name: string; folder: boolean } | null
  /** 发布的一版更新内容（release，没有 actor）：第一条的标题、一共几条 */
  release?: { id: string; version: string; title: string; titleEn: string | null; count: number } | null
}

export interface ActivityPage {
  items: ActivityItem[]
  nextCursor: string | null
}

/** activity.read 的 data：ids 是读了哪几条，all 是全部读了；unreadCount 是服务器算的新未读数 */
export interface ActivityReadChange {
  ids?: string[]
  all?: boolean
  unreadCount: number
}

type Pages = InfiniteData<ActivityPage, string | null>

/** 所有动态的查询共用这个开头 */
export const activityKey = ['activity'] as const
export const activityListKey = (filter: ActivityFilter) => ['activity', 'list', filter] as const
export const activityCountKey = ['activity', 'unread-count'] as const

export function useActivityList(filter: ActivityFilter) {
  return useInfiniteQuery({
    queryKey: activityListKey(filter),
    queryFn: ({ pageParam }) =>
      api<ActivityPage>(`/api/activity?filter=${filter}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  })
}

/** 未读数。接口出错（比如连着旧服务器）当作 0，不让左栏的其他东西跟着坏 */
export function useActivityUnread(): number {
  const count = useQuery({
    queryKey: activityCountKey,
    queryFn: () => api<{ count: number }>('/api/activity/unread-count'),
    staleTime: 60_000,
  })
  return count.data?.count ?? 0
}

export const markActivityRead = (id: string) => post<void>(`/api/activity/${id}/read`)
export const markAllActivityRead = () => post<void>('/api/activity/read-all')
/** 在看这个会话：里面别人给我点的表情（回应）算已读。@ 和回复照旧按聊天里读到的位置自动已读 */
export const markConversationActivityRead = (conversationId: string) =>
  post<void>(`/api/activity/conversations/${conversationId}/read`)

const lists = (client: QueryClient) => client.getQueriesData<Pages>({ queryKey: ['activity', 'list'] })

/** 缓存里已有的这一条（任何一份列表里） */
function cached(client: QueryClient, id: string): ActivityItem | undefined {
  for (const [, data] of lists(client)) {
    for (const page of data?.pages ?? []) {
      const found = page.items.find((i) => i.id === id)
      if (found) return found
    }
  }
  return undefined
}

/** 每个筛选只看一种动态，和后端 ActivityService 的 KIND_FILTERS 一样 */
const KIND_OF: Partial<Record<ActivityFilter, ActivityKind>> = {
  mentions: 'mention',
  reactions: 'reaction',
  invites: 'calendar_invite',
  teams: 'team_added',
  updates: 'release',
}

const matches = (filter: ActivityFilter, item: ActivityItem) =>
  filter === 'all' || (filter === 'unread' ? !item.read : KIND_OF[filter] === item.kind)

/**
 * 新来了一条（WebSocket activity.created）：放到各份列表最前面（同一个 id 的旧条目先拿掉：同一个人对同一条消息换了表情就是这样），
 * 未读数加一（这一条本来就在缓存里而且没读的除外）。换表情、日历重新邀请时 id 不变：缓存里没有它就不知道算没算过，未读数问服务器
 */
export function applyActivityCreated(client: QueryClient, item: ActivityItem) {
  const before = cached(client, item.id)
  // 又发布了一版：更新内容的页面、「关于」里的版本号跟着换
  if (item.kind === 'release') void client.invalidateQueries({ queryKey: releasesKey })
  for (const [key, data] of lists(client)) {
    if (!data) continue
    const filter = key[2] as ActivityFilter
    const pages = data.pages.map((p) => ({ ...p, items: p.items.filter((i) => i.id !== item.id) }))
    if (matches(filter, item) && pages.length > 0) pages[0] = { ...pages[0], items: [item, ...pages[0].items] }
    client.setQueryData<Pages>(key, { ...data, pages })
  }
  if (!item.read && !(before && !before.read)) {
    const count = client.getQueryData<{ count: number }>(activityCountKey)
    if (count && (before || (item.kind !== 'reaction' && item.kind !== 'calendar_invite'))) client.setQueryData(activityCountKey, { count: count.count + 1 })
    else void client.invalidateQueries({ queryKey: activityCountKey })
  }
}

/**
 * 读了（自己点了，或 WebSocket activity.read 说别的设备读了、聊天里读到了）：列表里标成已读，「未读」那份把它们拿掉，未读数换成服务器给的
 */
export function applyActivityRead(client: QueryClient, change: ActivityReadChange) {
  const hit = (item: ActivityItem) => change.all === true || (change.ids ?? []).includes(item.id)
  for (const [key, data] of lists(client)) {
    if (!data) continue
    const filter = key[2] as ActivityFilter
    const pages = data.pages.map((p) => {
      const items = p.items.map((i) => (hit(i) ? { ...i, read: true } : i))
      return { ...p, items: filter === 'unread' ? items.filter((i) => !i.read) : items }
    })
    client.setQueryData<Pages>(key, { ...data, pages })
  }
  client.setQueryData(activityCountKey, { count: change.unreadCount })
}

/** 只对自己删了消息、清空了聊天（WebSocket activity.removed）：列表里拿掉这几条，未读数换成服务器给的 */
export function applyActivityRemoved(client: QueryClient, change: { ids: string[]; unreadCount: number }) {
  const gone = new Set(change.ids)
  for (const [key, data] of lists(client)) {
    if (!data) continue
    const pages = data.pages.map((p) => ({ ...p, items: p.items.filter((i) => !gone.has(i.id)) }))
    client.setQueryData<Pages>(key, { ...data, pages })
  }
  client.setQueryData(activityCountKey, { count: change.unreadCount })
}

/** 自己点了一条：先在本地标已读（未读数按缓存里这条是不是没读来减），再告诉服务器 */
export function readLocally(client: QueryClient, id: string) {
  const item = cached(client, id)
  const count = client.getQueryData<{ count: number }>(activityCountKey)
  const unread = item && !item.read ? 1 : 0
  applyActivityRead(client, { ids: [id], unreadCount: Math.max(0, (count?.count ?? 0) - unread) })
}
