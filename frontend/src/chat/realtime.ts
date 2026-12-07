// WebSocket 连接（STOMP）。只收推送，写操作都走 HTTP。见 docs/events.md
import { Client } from '@stomp/stompjs'
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { meKey } from '../api/account'
import {
  dropConversation,
  findConversation,
  listKeyOf,
  patchConversation,
  presenceKey,
  upsertConversation,
  type PresenceMap,
} from '../api/conversations'
import type { Conversation, Me, Member, Message, Person, RealtimeEvent, Team } from '../api/types'
import { desktop } from '../desktop/bridge'
import { iconFor } from '../desktop/notifyIcon'
import { applyAccountPreferences } from '../lib/accountPreferences'
import { useMessageStore } from './messageStore'
import { bindQueryClient, receive, resyncAll } from './sync'

export type ConnectionStatus = 'connecting' | 'online' | 'offline'

export const useConnection = create<{ status: ConnectionStatus }>()(() => ({ status: 'connecting' }))

let client: Client | null = null
/** 我现在是不是离开（lib/activity.ts 算的），和这条连接上最后报给服务器的值 */
let away = false
let reported = false
/** 每次上报的序号，只增不减：服务器不保证同一条连接的帧按顺序处理，靠它丢掉晚到的旧上报 */
let seq = 0

/** 报我的离开状态：只在连着、且和这条连接上报过的不一样时才发。没连上时记住，连上后再发 */
export function reportAway(next: boolean) {
  away = next
  sendAway()
}

function sendAway() {
  if (!client?.connected || away === reported) return
  seq += 1
  client.publish({ destination: '/app/presence', body: JSON.stringify({ away, seq }) })
  reported = away
}

export function startRealtime(queryClient: QueryClient, meId: string) {
  stopRealtime()
  bindQueryClient(queryClient)
  away = false
  let everConnected = false
  let checkedSinceConnect = false
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const stomp = new Client({
    brokerURL: `${scheme}://${location.host}/ws`,
    reconnectDelay: 2000,
    heartbeatIncoming: 10_000,
    heartbeatOutgoing: 10_000,
    onConnect: () => {
      checkedSinceConnect = false
      stomp.subscribe('/user/queue/events', (frame) => {
        handle(queryClient, meId, JSON.parse(frame.body) as RealtimeEvent)
      })
      useConnection.setState({ status: 'online' })
      // 服务器把新连接当作在用：离开着就马上再报一次
      reported = false
      sendAway()
      // 第一次连上时页面刚加载过数据；之后每次重连都可能漏了东西，重新拉
      if (everConnected) resync(queryClient)
      everConnected = true
    },
    onWebSocketClose: () => {
      useConnection.setState({ status: everConnected ? 'offline' : 'connecting' })
      // 连上过又断了：可能是被踢下线（停用、重设密码）。问一次还登录着没有，没有就回登录页。
      // 只在每次断开后问一次；网络断了、服务器停了就什么都不做，照旧显示「重新连接中」
      if (everConnected && !checkedSinceConnect) {
        checkedSinceConnect = true
        void checkStillSignedIn(queryClient)
      }
    },
  })
  client = stomp
  stomp.activate()
  window.addEventListener('offline', onOffline)
  window.addEventListener('online', onOnline)
}

export function stopRealtime() {
  window.removeEventListener('offline', onOffline)
  window.removeEventListener('online', onOnline)
  void client?.deactivate()
  client = null
  bindQueryClient(null)
}

/**
 * 问服务器「我还登录着吗」：回 401 就把缓存里的用户清掉，守卫会送去登录页。
 * 不用 invalidateQueries：服务器停了的时候那样会让整个页面变成「连不上服务器」
 */
async function checkStillSignedIn(queryClient: QueryClient) {
  try {
    const res = await fetch('/api/me', { credentials: 'include' })
    if (res.status === 401) queryClient.setQueryData<Me | null | undefined>(meKey, (me) => (me ? null : me))
  } catch {
    // 连不上服务器：等重连
  }
}

function onOffline() {
  if (useConnection.getState().status === 'online') useConnection.setState({ status: 'offline' })
}

/** 网络恢复时，旧连接可能还没发现自己断了：直接断开重连，不等心跳超时 */
function onOnline() {
  if (client?.connected) client.forceDisconnect()
}

function resync(queryClient: QueryClient) {
  void queryClient.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] === 'chats' || q.queryKey[0] === 'presence' || (q.queryKey[0] === 'teams' && q.queryKey[2] === 'conversations'),
  })
  // 断线期间可能被加进或移出了团队
  void queryClient.invalidateQueries({ queryKey: ['teams'], exact: true })
  void resyncAll()
}

export const mentionsMe = (m: Message, meId: string) => m.senderId !== meId && (m.mentionsAll || m.mentionIds.includes(meId))

/** 处理一条推送事件。导出给测试用 */
export function handle(queryClient: QueryClient, meId: string, event: RealtimeEvent) {
  switch (event.type) {
    case 'message.created': {
      const message = event.data
      receive(event.seq, message)
      if (!findConversation(queryClient, event.conversationId)) {
        void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'chats' || q.queryKey[2] === 'conversations' })
        return
      }
      patchConversation(queryClient, event.conversationId, (c) => {
        if (event.seq <= c.lastSeq && message.senderId !== meId) return c
        const mine = message.senderId === meId
        // 系统消息（改群名）不算未读，也不算 @
        const counts = !mine && !message.systemEvent && message.seq > c.lastReadSeq
        return {
          ...c,
          lastSeq: Math.max(c.lastSeq, event.seq),
          lastMessageAt: message.createdAt,
          // 自己发的普通消息算已读；系统消息服务器不推进已读，这里也不推进
          lastReadSeq: mine && !message.systemEvent ? Math.max(c.lastReadSeq, message.seq) : c.lastReadSeq,
          unreadCount: counts ? c.unreadCount + 1 : c.unreadCount,
          mentionCount: counts && mentionsMe(message, meId) ? c.mentionCount + 1 : c.mentionCount,
        }
      })
      return
    }
    case 'message.updated': {
      const message = event.data
      receive(event.seq, message)
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, lastSeq: Math.max(c.lastSeq, event.seq) }))
      // 别人撤回了我还没读的消息：未读数和 @ 数要重新算，让服务器算
      if (message.deletedAt && message.senderId !== meId) {
        const c = findConversation(queryClient, event.conversationId)
        if (c && message.seq > c.lastReadSeq) {
          void queryClient.invalidateQueries({ queryKey: listKeyOf(c.teamId) })
        }
      }
      return
    }
    case 'read.updated':
      patchConversation(queryClient, event.conversationId, (c) => readUpTo(c, event.data.lastReadSeq, meId))
      return
    case 'conversation.added':
    case 'conversation.updated':
      upsertConversation(queryClient, event.data)
      return
    case 'conversation.removed':
      dropConversation(queryClient, event.conversationId)
      useMessageStore.getState().forget(event.conversationId)
      return
    case 'conversation.renamed':
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, name: event.data.name }))
      return
    case 'conversation.changed': {
      // 负责人改了频道的名字、说明或公告模式：标题、说明、输入框马上跟着变
      const { name, topic, postPolicy } = event.data
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, name, topic, postPolicy }))
      return
    }
    case 'conversation.members':
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, memberIds: event.data.memberIds }))
      return
    case 'presence.changed':
      queryClient.setQueryData<PresenceMap>(presenceKey, (presence) => {
        if (!presence) return presence
        const { userId, online } = event.data
        // 老服务器只给 online，没有 status
        const status = event.data.status ?? (online ? 'online' : 'offline')
        const { [userId]: _, ...rest } = presence
        return status === 'offline' ? rest : { ...rest, [userId]: status }
      })
      return
    case 'user.updated': {
      // 改名或换头像：成员缓存里这个人的名字和照片地址都换掉
      const { userId, displayName, avatarUrl } = event.data
      patchMember(queryClient, userId, { displayName, avatarUrl })
      return
    }
    case 'team.updated': {
      // 被加进团队、团队改名、我的角色变了：重新拉团队列表（左栏出现新团队、新名字）和这个团队的成员，管理后台的团队列表也刷新
      const { teamId } = event.data
      void queryClient.invalidateQueries({ queryKey: ['teams'], exact: true })
      void queryClient.invalidateQueries({ queryKey: ['teams', teamId, 'members'] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'teams'] })
      return
    }
    case 'team.removed': {
      // 团队被删了或者我被移出了：从左栏拿掉，再问一次服务器。正在看这个团队的页面会自己跳回「聊天」（TeamGate）
      const { teamId } = event.data
      queryClient.setQueryData<Team[]>(['teams'], (list) => list?.filter((t) => t.id !== teamId))
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] === 'teams' && q.queryKey[1] === teamId })
      void queryClient.invalidateQueries({ queryKey: ['teams'], exact: true })
      return
    }
    case 'me.updated': {
      queryClient.setQueryData<Me | null>(meKey, (me) => (me ? { ...me, ...event.data } : me))
      applyAccountPreferences(event.data)
      // 自己的名字和照片也出现在成员列表里
      patchMember(queryClient, meId, { displayName: event.data.displayName, avatarUrl: event.data.avatarUrl })
      return
    }
    case 'notification': {
      // 只有桌面版处理：浏览器里由 service worker 的推送负责。正在看这个窗口时不弹
      const bridge = desktop
      if (!bridge || (document.hasFocus() && document.visibilityState === 'visible')) return
      // 图标用发消息人的照片，拿不到（或没有照片）就让外壳用应用图标
      const { title, body, url, mention, senderAvatarUrl } = event.data
      void iconFor(senderAvatarUrl ?? null).then((icon) => bridge.notify({ title, body, url, mention, icon }))
      return
    }
  }
}

/** 改缓存里某个人的资料：所有团队的成员列表，和按 id 查到的人（聊天里用） */
function patchMember(queryClient: QueryClient, userId: string, change: Pick<Member, 'displayName' | 'avatarUrl'>) {
  for (const [key, list] of queryClient.getQueriesData<Member[]>({ queryKey: ['teams'] })) {
    if (key[2] !== 'members' || !list) continue
    queryClient.setQueryData(key, list.map((m) => (m.userId === userId ? { ...m, ...change } : m)))
  }
  for (const [key, list] of queryClient.getQueriesData<Person[]>({ queryKey: ['users', 'ids'] })) {
    if (!list?.some((p) => p.id === userId)) continue
    queryClient.setQueryData(key, list.map((p) => (p.id === userId ? { ...p, ...change } : p)))
  }
}

/** 读到某处以后的未读数：消息在本地就自己数，否则只知道读完了没有 */
export function readUpTo(c: Conversation, lastReadSeq: number, meId: string): Conversation {
  const read = Math.max(c.lastReadSeq, lastReadSeq)
  const local = useMessageStore.getState().byConversation[c.id]
  let unread = c.unreadCount
  let mentions = c.mentionCount
  if (read >= c.lastSeq) {
    unread = 0
    mentions = 0
  } else if (local?.loaded && local.messages[0] && local.messages[0].seq <= read + 1) {
    const left = local.messages.filter((m) => m.seq > read && m.senderId !== meId && !m.deletedAt && !m.systemEvent)
    unread = left.length
    mentions = left.filter((m) => mentionsMe(m, meId)).length
  }
  return { ...c, lastReadSeq: read, unreadCount: unread, mentionCount: mentions }
}

