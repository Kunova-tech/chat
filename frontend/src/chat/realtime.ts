// WebSocket 连接（STOMP）。只收推送，写操作都走 HTTP。见 docs/events.md
import { Client, TickerStrategy } from '@stomp/stompjs'
import type { QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { meKey } from '../api/account'
import {
  applyListOrder,
  applyTopicOrder,
  conversationKey,
  conversationLists,
  dropConversation,
  findConversation,
  allLastSeenKey,
  lastSeenKey,
  listKeyOf,
  mergeRead,
  patchConversation,
  myPresenceKey,
  presenceKey,
  upsertConversation,
  type PresenceMap,
} from '../api/conversations'
import type {
  ActiveCall,
  Conversation,
  Me,
  Member,
  Message,
  NotificationNotice,
  Person,
  ProfileDetails,
  RealtimeEvent,
  Team,
} from '../api/types'
import { activityKey, applyActivityCreated, applyActivityRead, applyActivityRemoved } from '../api/activity'
import { calendarKey } from '../api/calendar'
import { releaseBoardKey, releasesKey } from '../api/releases'
import { workKey } from '../api/work'
import { refreshStickers } from '../api/stickers'
import { applyTeamOrder } from '../api/teams'
import { callKey } from '../api/calls'
import { useCallStore } from '../calls/callStore'
import { desktop } from '../desktop/bridge'
import { catchUpNotices, noteNotice } from '../desktop/missedNotices'
import { iconFor } from '../desktop/notifyIcon'
import { closeNotices } from '../notifications/closeNotices'
import { isNativeApp } from '../native/bridge'
import { playMessageSound } from '../notifications/messageSound'
import { applyAccountPreferences } from '../lib/accountPreferences'
import { useMessageStore } from './messageStore'
import { refreshShared } from './detailsPanelState'
import { withChangedMessage, withNewMessage } from './lastMessage'
import { forgetReads, retryReads } from './reportRead'
import { applyTyping, clearTyping } from './typing'
import { bindQueryClient, chatRemoved, receive, resyncAll } from './sync'

export type ConnectionStatus = 'connecting' | 'online' | 'offline'

export const useConnection = create<{ status: ConnectionStatus }>()(() => ({ status: 'connecting' }))

let client: Client | null = null
/** 我现在是不是离开（lib/activity.ts 算的），和这条连接上最后报给服务器的值 */
let away = false
/** 离开时：最后一次在用是什么时候 */
let activeAt = 0
/** 屏幕上打开着的会话（MessageList 告诉的）。窗口不在前台时不算在看，见 viewingNow */
let shown: string | null = null
let reported: { away: boolean; viewing: string | null } = { away: false, viewing: null }
/** 每次上报的序号，只增不减：服务器不保证同一条连接的帧按顺序处理，靠它丢掉晚到的旧上报 */
let seq = 0

/** 报我的离开状态：只在连着、且和这条连接上报过的不一样时才发。没连上时记住，连上后再发 */
export function reportAway(next: boolean, since = Date.now()) {
  if (next && !away) activeAt = since
  away = next
  sendPresence()
}

/**
 * 屏幕上打开了这个会话，返回「关掉了」。我正看着的时候，服务器不给我的任何一台设备发它的通知
 * （在电话上看着，电脑就不用再弹；iPhone 上开着时也不会闪一下）
 */
export function showConversation(conversationId: string) {
  shown = conversationId
  sendPresence()
  return () => {
    if (shown !== conversationId) return
    shown = null
    sendPresence()
  }
}

const viewingNow = () => (document.visibilityState === 'visible' && document.hasFocus() ? shown : null)

function sendPresence() {
  const viewing = viewingNow()
  if (!client?.connected || (away === reported.away && viewing === reported.viewing)) return
  seq += 1
  const idle = away ? { idleMs: Math.max(0, Math.round(Date.now() - activeAt)) } : {}
  client.publish({ destination: '/app/presence', body: JSON.stringify({ away, viewing, seq, ...idle }) })
  reported = { away, viewing }
}

let lastSeenTimer: ReturnType<typeof setTimeout> | undefined
/** 成员名单的「最后在线」重新拉：等一秒合并成一次，服务器更新时大家一起断开、连上，不会每个人拉一遍 */
function refreshLastSeenList(queryClient: QueryClient) {
  if (lastSeenTimer) return
  lastSeenTimer = setTimeout(() => {
    lastSeenTimer = undefined
    void queryClient.invalidateQueries({ queryKey: allLastSeenKey })
  }, 1000)
}

/** 服务器每隔这么久发一次心跳（两边约好的），连着的话最多隔这么久总能收到点东西 */
const HEARTBEAT_MS = 10_000
/**
 * 一次连接最多等这么久连上（握手加服务器回 CONNECTED），等不到就丢掉重来。
 * 心跳要连上以后才开始算，没有这个的话，换网络、电脑睡醒、部署时旧后端正在停，一次卡在半路的连接会一直挂着，
 * 页面永远停在「连接断开」，只能刷新
 */
export const CONNECT_TIMEOUT_MS = 10_000
/** 打开页面后过了这么久才第一次连上：当时拉的列表也要重新拉 */
export const SLOW_START_MS = 2_000
/** 切到后台超过这么久再回来才检查连接（短暂切走不折腾） */
export const RESUME_CHECK_AFTER_MS = 15_000
/** 回到前台后等这么一会儿：连接还活着的话，后台期间攒下的心跳这时候会到 */
export const RESUME_GRACE_MS = 1_000

/** 最后一次收到服务器的东西（心跳、事件）是什么时候 */
let lastHeard = 0
let hiddenAt: number | null = null
let resumeTimer = 0
/** 这次断开是我们自己为了重连断的：不显示「连接断开」，显示连接中 */
let quietClose = false

/**
 * 能不能在后台线程发心跳：stompjs 用 blob: 地址开 Worker，网站的安全设置（CSP 的 worker-src）要允许，老浏览器可能没有 Worker。
 * 安全设置不让时 Chrome 不报错、只是 Worker 悄悄起不来，所以要等它真的回一句话才算能用；
 * 没确认之前用普通定时器，免得心跳整个发不出去。页面一加载就开始试（几十毫秒），通常连接建立前就有结果
 */
let workerOk = false
let workerProbe: Promise<void> | null = null
function probeWorker(): Promise<void> {
  workerProbe ??= new Promise<boolean>((resolve) => {
    if (typeof Worker === 'undefined' || typeof URL.createObjectURL !== 'function') return resolve(false)
    try {
      const url = URL.createObjectURL(new Blob(['self.postMessage(1)'], { type: 'text/javascript' }))
      const worker = new Worker(url)
      const done = (ok: boolean) => {
        window.clearTimeout(timer)
        worker.terminate()
        URL.revokeObjectURL(url)
        resolve(ok)
      }
      const timer = window.setTimeout(() => done(false), 3000)
      worker.onmessage = () => done(true)
      worker.onerror = () => done(false)
    } catch {
      resolve(false)
    }
  }).then((ok) => {
    workerOk = ok
    // 连接已经开了：下次重连起用后台线程
    if (ok && client) client.heartbeatStrategy = TickerStrategy.Worker
  })
  return workerProbe
}
void probeWorker()

/** 测试用：重新试一次能不能开 Worker */
export function probeWorkerAgainForTests() {
  workerOk = false
  workerProbe = null
  return probeWorker()
}

export function startRealtime(queryClient: QueryClient, meId: string) {
  stopRealtime()
  bindQueryClient(queryClient)
  away = false
  let everConnected = false
  const startedAt = Date.now()
  let failedFirst = false
  let checkedSinceConnect = false
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const stomp = new Client({
    brokerURL: `${scheme}://${location.host}/ws`,
    // 桌面版说明自己的身份：它连着的时候服务器不再给这个人发浏览器推送（同一条消息不弹两次，
    // 点浏览器那条也不会另开一个 Chat 窗口）
    connectHeaders: desktop ? { 'chat-client': 'desktop' } : {},
    reconnectDelay: 2000,
    connectionTimeout: CONNECT_TIMEOUT_MS,
    heartbeatIncoming: HEARTBEAT_MS,
    heartbeatOutgoing: HEARTBEAT_MS,
    // 标签页在后台放久了，浏览器会把页面里的定时器放慢到一分钟一次，心跳发不出去，服务器以为人走了就把连接关掉。
    // 后台线程（Worker）里的定时器不会被这样放慢；开不了 Worker 时（老浏览器、安全设置不让）照旧用普通定时器
    heartbeatStrategy: workerOk ? TickerStrategy.Worker : TickerStrategy.Interval,
    // 发现连接死了（心跳没了、我们自己断开）时直接丢掉，不等关闭握手：手机上死掉的连接关不干净，会拖好久才开始重连
    discardWebsocketOnCommFailure: true,
    onHeartbeatReceived: () => {
      lastHeard = Date.now()
    },
    onConnect: () => {
      lastHeard = Date.now()
      quietClose = false
      checkedSinceConnect = false
      stomp.subscribe('/user/queue/events', (frame) => {
        lastHeard = Date.now()
        handle(queryClient, meId, JSON.parse(frame.body) as RealtimeEvent)
      })
      useConnection.setState({ status: 'online' })
      // 服务器把新连接当作在用、没在看哪个会话：不是这样就马上再报一次
      reported = { away: false, viewing: null }
      sendPresence()
      // 每次重连都可能漏了东西，重新拉；第一次就没连上、连了好一会儿才连上的（服务器正在更新、网慢）也一样，页面打开时拉的已经旧了。
      // 很快就连上的，列表刚拉过，不再拉；只补打开着的会话：从拉完到连上这一小会儿里来的消息、别人读了，推送都收不到，
      // 消息要等下一条来才出现，「已读」一直不出来。断网时从本机缓存打开的会话（chat/localCache.ts）也是这时补
      if (everConnected || failedFirst || Date.now() - startedAt > SLOW_START_MS) resync(queryClient)
      else {
        void queryClient.invalidateQueries({ queryKey: ['reads'] })
        void resyncAll()
      }
      // 断网时看过的，这时才报得上。上面拉会话列表和这个同时发出去，拉到的可能还是没报上的样子（又冒出「1 条未读」）：
      // 有报上的就再拉一次
      void retryReads().then((some) => {
        if (some && client === stomp) refreshLists(queryClient)
      })
      // 每次连上都问一下有没有电话在打给我：点了来电通知才打开的页面、断线期间打来的电话，都收不到那次 call.ringing
      void useCallStore.getState().catchUpRinging()
      // 桌面版：断线（节能模式、睡眠）期间的通知补弹；第一次连上只记起点
      if (desktop) void catchUpNotices(showDesktopNotice)
      everConnected = true
    },
    onWebSocketClose: () => {
      if (!everConnected) failedFirst = true
      if (quietClose) {
        // 我们自己断的，马上就重连：不报「连接断开」。连不上的话下一次断开就照常显示了
        quietClose = false
        useConnection.setState({ status: 'connecting' })
        return
      }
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
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('focus', sendPresence)
  window.addEventListener('blur', sendPresence)
}

export function stopRealtime() {
  window.removeEventListener('offline', onOffline)
  window.removeEventListener('online', onOnline)
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('focus', sendPresence)
  window.removeEventListener('blur', sendPresence)
  window.clearTimeout(resumeTimer)
  clearTimeout(lastSeenTimer)
  lastSeenTimer = undefined
  hiddenAt = null
  quietClose = false
  void client?.deactivate()
  client = null
  bindQueryClient(null)
  forgetReads()
}

/**
 * 手机锁屏、切到别的 App（或电脑上标签页放在后台很久）时，系统常常把连接掐掉，页面却要等心跳超时（十几二十秒）才发现，
 * 这期间一直显示「连接断开」、收不到新消息。回到前台时自己检查：一会儿内没收到服务器的任何东西，就当连接死了，马上重连
 */
function onVisibility() {
  // 锁屏、切走时页面很快会被系统冻住：马上报「没在看了」，不等画面更新
  sendPresence()
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now()
    return
  }
  const awayFor = hiddenAt === null ? 0 : Date.now() - hiddenAt
  hiddenAt = null
  if (awayFor < RESUME_CHECK_AFTER_MS || !client) return
  window.clearTimeout(resumeTimer)
  resumeTimer = window.setTimeout(() => {
    const c = client
    if (!c) return
    // 连着、而且最近一个心跳周期里听到过服务器：活着，不用管
    if (c.connected && Date.now() - lastHeard <= HEARTBEAT_MS + RESUME_GRACE_MS) return
    void reconnectNow(c)
  }, RESUME_GRACE_MS)
}

/**
 * 手机上下拉刷新：连接看着不对（没连上、或者一个心跳周期里没听到服务器）就马上重连，连上后照常补拉；
 * 再把这一页正在用的数据都重新拉一遍（聊天列表、未读、团队、动态……），拉完才返回（转圈转到这时）
 */
export async function pullRefresh(queryClient: QueryClient) {
  const c = client
  if (c && !(c.connected && Date.now() - lastHeard <= HEARTBEAT_MS + RESUME_GRACE_MS)) void reconnectNow(c)
  await queryClient.refetchQueries({ type: 'active' })
}

/** 丢掉现在的连接马上重连（不等库里的重连间隔）；连上后照常补拉漏掉的消息 */
async function reconnectNow(c: Client) {
  quietClose = c.connected
  useConnection.setState({ status: 'connecting' })
  await c.deactivate({ force: true })
  if (client === c) c.activate()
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

/**
 * 网络恢复时马上重连：旧连接可能还没发现自己断了（不等心跳超时）；已经断了的，正在等下一次重试、
 * 或者有一次在断网时发出去卡住了（不等重试间隔和连接超时）
 */
function onOnline() {
  if (client) void reconnectNow(client)
}

/** 会话列表（聊天、各个团队的频道）重新拉 */
const refreshLists = (queryClient: QueryClient) =>
  void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'chats' || q.queryKey[2] === 'conversations' })

/** 重连后补上断线期间可能漏掉的东西。导出给测试用 */
export function resync(queryClient: QueryClient) {
  // 通话事件不补发：进行中的通话缓存清掉重拉（打开着的会话会重新问服务器，会话列表的电话图标等下一次 call.updated），
  // 来电先收起来，免得漏了停响事件以后一直响
  void queryClient.resetQueries({ queryKey: ['call'] })
  // 断线期间日历可能有变化
  void queryClient.invalidateQueries({ queryKey: calendarKey })
  // 断线期间动态可能有新的、有别的设备读过的
  void queryClient.invalidateQueries({ queryKey: activityKey })
  void queryClient.invalidateQueries({ queryKey: releasesKey })
  useCallStore.getState().clearIncoming()
  void queryClient.invalidateQueries({
    predicate: (q) =>
      q.queryKey[0] === 'chats' ||
      q.queryKey[0] === 'presence' ||
      q.queryKey[0] === 'reads' ||
      q.queryKey[0] === 'conversation' ||
      (q.queryKey[0] === 'teams' && q.queryKey[2] === 'conversations'),
  })
  // 断线期间可能被加进或移出了团队
  void queryClient.invalidateQueries({ queryKey: ['teams'], exact: true })
  void resyncAll()
}

export const mentionsMe = (m: Message, meId: string) => m.senderId !== meId && (m.mentionsAll || m.mentionIds.includes(meId))

/** 正在等头像、还没交给外壳的桌面通知：key（会话 id）→ 第几条。会话读过了、或者同一个会话又来了更新的，旧的就作废 */
const pendingNotices = new Map<string, number>()
let noticeTicket = 0

/** 通话记录可能算我未读：没接通的私聊、小群来电（会议和接通了的谁都不算） */
const maybeMissed = (m: Message) => !!m.call && !m.call.answered && m.call.kind !== 'meeting'

/**
 * 让桌面版外壳弹系统通知（notification 事件，或者重连后补的）。只有桌面版处理：浏览器里由 service worker 的推送负责。
 * 正在看这个窗口时不弹
 */
function showDesktopNotice(conversationId: string | null, notice: NotificationNotice) {
  const bridge = desktop
  if (!bridge || (document.hasFocus() && document.visibilityState === 'visible')) return
  // 图标用发消息人的照片，拿不到（或没有照片）就让外壳用应用图标
  const { title, body, url, mention, senderAvatarUrl, tag } = notice
  // key：同一个会话只留一条，看过了收掉（0.1.17 起的外壳）。日历提醒不属于会话，用它的 tag（calendar-事件 id）：
  // 没有 key 的通知外壳不记着，被回收以后再点就没反应了
  const key = conversationId ?? tag
  const ticket = ++noticeTicket
  pendingNotices.set(key, ticket)
  void iconFor(senderAvatarUrl ?? null).then((icon) => {
    // 等头像的这一会儿里会话被读过了（比如在手机上），或者又来了一条更新的：这条不弹，不然它会一直留在通知中心里
    if (pendingNotices.get(key) !== ticket) return
    pendingNotices.delete(key)
    // 0.3.0 起的外壳：Windows 不响，提示音由网页放（或者关了）
    bridge.notify({ title, body, url, mention, icon, key, silent: bridge.pageSounds === true })
  })
}

/** 处理一条推送事件。导出给测试用 */
export function handle(queryClient: QueryClient, meId: string, event: RealtimeEvent) {
  switch (event.type) {
    case 'message.created': {
      const message = event.data
      receive(event.seq, message)
      // 他的消息到了，「正在输入」就收起
      clearTyping(event.conversationId, message.senderId)
      if (!findConversation(queryClient, event.conversationId)) {
        void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'chats' || q.queryKey[2] === 'conversations' })
        return
      }
      patchConversation(queryClient, event.conversationId, (c) => {
        if (event.seq <= c.lastSeq && message.senderId !== meId) return c
        const mine = message.senderId === meId
        // 系统消息（改群名）不算未读，也不算 @；通话记录算不算看下面
        const counts = !mine && !message.systemEvent && !message.call && message.seq > c.lastReadSeq
        return {
          ...withNewMessage(c, message),
          lastSeq: Math.max(c.lastSeq, event.seq),
          // 自己发的普通消息算已读；系统消息和通话记录服务器不推进已读，这里也不推进
          lastReadSeq: mine && !message.systemEvent && !message.call ? Math.max(c.lastReadSeq, message.seq) : c.lastReadSeq,
          unreadCount: counts ? c.unreadCount + 1 : c.unreadCount,
          mentionCount: counts && mentionsMe(message, meId) ? c.mentionCount + 1 : c.mentionCount,
        }
      })
      // 通话记录只对没接到的人算未读（接通了的、会议谁都不算）。没接通时谁拒接了这边不知道，让服务器重新算
      if (message.call && message.senderId !== meId && maybeMissed(message)) {
        void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'chats' || q.queryKey[2] === 'conversations' })
      }
      return
    }
    case 'message.updated': {
      const message = event.data
      receive(event.seq, message)
      patchConversation(queryClient, event.conversationId, (c) => ({
        ...withChangedMessage(c, message),
        lastSeq: Math.max(c.lastSeq, event.seq),
      }))
      if (message.deletedAt) refreshShared(queryClient, event.conversationId)
      // 别人撤回了我还没读的消息：未读数和 @ 数要重新算，让服务器算
      if (message.deletedAt && message.senderId !== meId) {
        const c = findConversation(queryClient, event.conversationId)
        if (c && message.seq > c.lastReadSeq) {
          void queryClient.invalidateQueries({ queryKey: listKeyOf(c.teamId) })
        }
      }
      return
    }
    case 'read.updated': {
      const c = findConversation(queryClient, event.conversationId)
      if (c && event.data.lastReadSeq < c.lastReadSeq) {
        // 比本地小：可能是别的设备「标为未读」，也可能是刚读完的旧回声（本地已经读到更后面）。
        // 不在本地猜，让服务器现在的值说了算：重新拉这份列表
        void queryClient.invalidateQueries({ queryKey: listKeyOf(c.teamId) })
        return
      }
      patchConversation(queryClient, event.conversationId, (x) => readUpTo(x, event.data.lastReadSeq, meId))
      // 我看过了这个会话（这台或别的设备上）：把它在通知栏里的通知收掉，像 Teams（Windows 版、安卓 App、网页推送）
      pendingNotices.delete(event.conversationId)
      closeNotices(event.conversationId)
      return
    }
    case 'read.receipt':
      mergeRead(queryClient, event.conversationId, event.data.userId, event.data.lastReadSeq)
      return
    case 'typing':
      if (event.data.userId !== meId) applyTyping(event.conversationId, event.data.userId, event.data.typing)
      return
    case 'messages.hidden': {
      // 自己在别的设备上只对自己删了几条：这里也拿掉；未读数里可能有它们，让服务器重新算
      const c = findConversation(queryClient, event.conversationId)
      // 删掉的正好是列表预览的那条，预览也要换成上一条：一起让服务器重新算（先看，拿掉以后就找不到了）
      const previewHidden = (useMessageStore.getState().byConversation[event.conversationId]?.messages ?? []).some(
        (m) => event.data.messageIds.includes(m.id) && m.seq === c?.lastMessage?.seq,
      )
      useMessageStore.getState().hide(event.conversationId, event.data.messageIds)
      refreshShared(queryClient, event.conversationId)
      if (c && (c.unreadCount > 0 || previewHidden)) void queryClient.invalidateQueries({ queryKey: listKeyOf(c.teamId) })
      return
    }
    case 'conversation.cleared':
      // 自己在别的设备上清空了聊天记录（读到的位置另有 read.updated）
      useMessageStore.getState().clearUpTo(event.conversationId, event.data.clearedSeq)
      patchConversation(queryClient, event.conversationId, (c) => ({
        ...c,
        clearedSeq: Math.max(c.clearedSeq ?? 0, event.data.clearedSeq),
      }))
      queryClient.setQueryData<Conversation>(conversationKey(event.conversationId), (c) =>
        c ? { ...c, clearedSeq: Math.max(c.clearedSeq ?? 0, event.data.clearedSeq) } : c,
      )
      return
    case 'activity.removed':
      // 只对自己删了消息、清空了聊天：动态里那几条跟着拿掉
      applyActivityRemoved(queryClient, event.data)
      return
    case 'conversation.added':
    case 'conversation.updated':
      upsertConversation(queryClient, event.data)
      return
    case 'chats.order':
      // 自己在别的设备上给「最近」排了顺序（或者回到按时间排）
      applyListOrder(queryClient, null, event.data.ids)
      return
    case 'channels.order':
      // 自己在别的设备上给一个团队的「频道」排了顺序（或者回到默认顺序）
      applyListOrder(queryClient, event.data.teamId, event.data.ids)
      return
    case 'topics.order':
      // 自己在别的设备上给一个频道的话题排了顺序
      applyTopicOrder(queryClient, event.data.channelId, event.data.ids)
      return
    case 'teams.order':
      // 自己在别的设备上给团队排了顺序
      applyTeamOrder(queryClient, event.data.ids)
      return
    case 'conversation.removed':
      // 带 clearedSeq 的是我自己删了聊天；不带的是我不在里面了（被移出、解散）
      if (event.data.clearedSeq !== undefined) return chatRemoved(event.conversationId, event.data.clearedSeq)
      dropConversation(queryClient, event.conversationId)
      useMessageStore.getState().forget(event.conversationId)
      return
    case 'conversation.renamed':
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, name: event.data.name }))
      return
    case 'conversation.icon':
      // 有人换了或删了小群的图标
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, iconUrl: event.data.iconUrl }))
      return
    case 'conversation.changed': {
      // 负责人改了频道的名字、说明或公告模式（话题：名字、图标、关闭）：标题、说明、输入框马上跟着变
      const { name, topic, postPolicy, topicIcon, closed, topicPolicy, createdBy } = event.data
      patchConversation(queryClient, event.conversationId, (c) => ({
        ...c, name, topic, postPolicy, topicIcon, closed, topicPolicy,
        // 频道主转让了：新旧频道主能不能「管理」马上跟着变（老服务器不带这一项，保持原样）
        createdBy: createdBy === undefined ? c.createdBy : createdBy,
      }))
      // 频道（或话题、工作组）改了名：下面的话题、子话题显示的「频道 › 话题」也跟着变
      for (const [key, list] of conversationLists(queryClient)) {
        if (!list?.some((c) => c.parentId === event.conversationId || c.channelId === event.conversationId)) continue
        queryClient.setQueryData<Conversation[]>(
          key,
          list.map((c) => {
            const parent = c.parentId === event.conversationId
            const root = c.channelId === event.conversationId
            return parent || root ? { ...c, ...(parent ? { parentName: name } : {}), ...(root ? { channelName: name } : {}) } : c
          }),
        )
      }
      return
    }
    case 'conversation.pins':
      // 置顶消息变了：直接写进这个会话的缓存（没打开过就没有缓存，打开时会去拉）
      queryClient.setQueryData<Conversation>(conversationKey(event.conversationId), (c) =>
        c ? { ...c, pinnedMessages: event.data.pinnedMessages } : c,
      )
      return
    case 'conversation.members':
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, memberIds: event.data.memberIds }))
      return
    case 'conversation.group': {
      // 小群换了群主、管理员，或者锁定、解锁
      const { ownerId, adminIds, managePolicy } = event.data
      patchConversation(queryClient, event.conversationId, (c) => ({ ...c, ownerId, adminIds, managePolicy }))
      return
    }
    case 'presence.changed': {
      const before = queryClient.getQueryData<PresenceMap>(presenceKey)?.[event.data.userId]
      queryClient.setQueryData<PresenceMap>(presenceKey, (presence) => {
        if (!presence) return presence
        const { userId, online } = event.data
        // 老服务器只给 online，没有 status
        const status = event.data.status ?? (online ? 'online' : 'offline')
        const { [userId]: _, ...rest } = presence
        return status === 'offline' ? rest : { ...rest, [userId]: status }
      })
      // 刚离开、刚下线、刚设了忙碌这些：「最后在线」换成新的时间
      const now = event.data.status ?? (event.data.online ? 'online' : 'offline')
      if (now !== 'online') {
        const { userId } = event.data
        void queryClient.invalidateQueries({ queryKey: lastSeenKey(userId) })
        // 成员名单上的先当作刚刚（本来不是在线的不动），免得闪一下很久以前的旧时间；准的时间一会儿一起拉
        if (before === 'online') {
          queryClient.setQueryData<Record<string, string>>(allLastSeenKey, (all) => all && { ...all, [userId]: new Date().toISOString() })
        }
        refreshLastSeenList(queryClient)
      }
      return
    }
    case 'presence.chosen':
      queryClient.setQueryData(myPresenceKey, event.data.status)
      return
    case 'user.updated': {
      // 改名、换头像、改资料卡：成员缓存里这个人的名字和照片地址换掉，查人的缓存里连部门、电话一起换
      const { userId, displayName, avatarUrl } = event.data
      patchMember(queryClient, userId, { displayName, avatarUrl }, detailsOf(event.data))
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
      patchMember(queryClient, meId, { displayName: event.data.displayName, avatarUrl: event.data.avatarUrl }, detailsOf(event.data))
      return
    }
    case 'calendar.changed':
      // 日历事件建了、改了、取消了，或者有人回复了：当前看的那段重新拉（见 docs/events.md）
      void queryClient.invalidateQueries({ queryKey: calendarKey })
      return
    case 'activity.created':
      // 动态来了新的一条（@我、回复我、点表情、邀请、加进团队）：放进列表，未读数加一
      applyActivityCreated(queryClient, event.data)
      return
    case 'work.changed':
      // 我的工作有变化（派了新的、交了、退回了……），或者在别的设备上看过了：红点、数字、工作表重新拉
      void queryClient.invalidateQueries({ queryKey: workKey })
      return
    case 'releases.changed':
      // 更新内容发布了、改了、删了，或者在别的设备上读了：铃铛、版本号、写更新的页面重新拉
      void queryClient.invalidateQueries({ queryKey: releasesKey })
      void queryClient.invalidateQueries({ queryKey: releaseBoardKey })
      return
    case 'stickers.changed':
      // 自己或别人改了我面板里的贴纸包，或者我在别的设备上加、移、排了包：面板和看过的包重新拉
      void refreshStickers(queryClient)
      return
    case 'activity.read':
      // 别的设备点了、或在聊天里读到了：列表标已读，未读数用服务器给的
      applyActivityRead(queryClient, event.data)
      return
    case 'notification':
      // 记下号：断线后从这之后补弹（missedNotices.ts）
      noteNotice(event.data.noticeId)
      // 提示音：各种设备上谁来响见 notifications/messageSound.ts（补弹的旧通知不响）
      void playMessageSound(event.data, {
        watching: document.hasFocus() && document.visibilityState === 'visible',
        native: isNativeApp,
        desktop,
      })
      showDesktopNotice(event.conversationId, event.data)
      return
    // 通话事件不占会话的号，不补拉：断线漏了的由重连时的 resync 收拾（见上面）；来电和停响交给 callStore。
    // 进行中的通话直接写进缓存（事件里就是完整的 ActiveCall）：会话列表的电话图标没打开过的会话也能显示
    case 'call.ringing':
      useCallStore.getState().ring({ ...event.data, conversationId: event.conversationId })
      return
    case 'call.stopRinging':
      useCallStore.getState().stopRinging(event.data.callId)
      return
    case 'call.updated':
      setActiveCall(queryClient, event.conversationId, event.data)
      return
    case 'call.ended':
      useCallStore.getState().stopRinging(event.data.callId)
      // 通话结束了：我还在里面就收起通话界面（不再调 leave，服务器那边已经结束）
      useCallStore.getState().ended(event.data.callId)
      setActiveCall(queryClient, event.conversationId, null)
      return
  }
}

/**
 * 推送说了这个会话现在的通话：先取消还在路上的那次查询再写。那次可能是通话结束前读的，回来得比 call.ended 晚
 * 就会把刚清掉的通话又写回来，之后没有事件再来纠正（一直显示「通话中」，也拨不出新电话）
 */
function setActiveCall(queryClient: QueryClient, conversationId: string, call: ActiveCall | null) {
  void queryClient.cancelQueries({ queryKey: callKey(conversationId) })
  queryClient.setQueryData(callKey(conversationId), call)
}

/** 改缓存里某个人的资料：所有团队的成员列表，和按 id 查到的人（聊天里用） */
/** 事件里带了资料卡两项才换（老服务器不带，就别把缓存里的清掉） */
function detailsOf(data: ProfileDetails): ProfileDetails {
  if (!('department' in data)) return {}
  return { department: data.department ?? null, departments: data.departments, phone: data.phone ?? null }
}

function patchMember(
  queryClient: QueryClient,
  userId: string,
  change: Pick<Member, 'displayName' | 'avatarUrl'>,
  details: ProfileDetails = {},
) {
  for (const [key, list] of queryClient.getQueriesData<Member[]>({ queryKey: ['teams'] })) {
    if (key[2] !== 'members' || !list) continue
    queryClient.setQueryData(key, list.map((m) => (m.userId === userId ? { ...m, ...change } : m)))
  }
  for (const [key, list] of queryClient.getQueriesData<Person[]>({ queryKey: ['users', 'ids'] })) {
    if (!list?.some((p) => p.id === userId)) continue
    queryClient.setQueryData(key, list.map((p) => (p.id === userId ? { ...p, ...change, ...details } : p)))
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
    // 没接通的来电按算未读数（拒接的人其实不算，前端分不出来，服务器下次给的数会纠正）
    const left = local.messages.filter(
      (m) => m.seq > read && m.senderId !== meId && !m.deletedAt && !m.systemEvent && (!m.call || maybeMissed(m)),
    )
    unread = left.length
    mentions = left.filter((m) => mentionsMe(m, meId)).length
  }
  return { ...c, lastReadSeq: read, unreadCount: unread, mentionCount: mentions }
}

