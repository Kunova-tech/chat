// 通话状态：谁在打进来（incoming）、我正在哪个通话里（current）。界面在 IncomingCall 和（任务 6 的）CallView
import { create } from 'zustand'
import { declineCall, joinCall, leaveCall, ringingCalls, startCall } from '../api/calls'
import type { JoinInfo } from '../api/types'

export interface IncomingCallInfo {
  callId: string
  conversationId: string
  kind: 'voice' | 'video'
  callerId: string
  /** 我在免打扰（或专注时间）里：窗口照样弹，不响铃 */
  quiet?: boolean
}

/**
 * 来电在本地最多响这么久（服务器 30 秒算未接，多留一点余量）。断线时漏了 call.stopRinging / call.ended，
 * 来电窗口和铃声也不会一直响下去
 */
export const LOCAL_RING_TIMEOUT_MS = 40_000
let ringTimer: ReturnType<typeof setTimeout> | undefined

/** 退出登录、换人登录加一：之前发出去的接听、发起、补查回来时发现变了，结果就不要 */
let epoch = 0
const sinceReset = () => {
  const then = epoch
  return () => then !== epoch
}

/**
 * 哪些通话在什么时候结束、停响了（一个只会变大的号）。接听、补查的请求回来时用它看「等的时候是不是已经结束、停响了」，
 * 迟到的回答不能把它又打开、又响起来。之后再来的（同一个通话再接一次）不受影响
 */
let clock = 0
const endedAt = new Map<string, number>()
const quietAt = new Map<string, number>()
const since = (when: Map<string, number>, callId: string, then: number) => (when.get(callId) ?? 0) > then

/** 接听、发起共用的序号：只有最后一次能打开通话界面 */
let latestJoin = 0

interface CallState {
  incoming: IncomingCallInfo | null
  current: { joinInfo: JoinInfo; minimized: boolean } | null
  /** 正在接听（join 请求还没回来）的 callId：同一台设备每个通话只能 join 一次，重复点击直接忽略 */
  accepting: string | null
  ring(event: IncomingCallInfo): void
  stopRinging(callId: string): void
  /** 收起来电（不调拒接）：重连后不知道断线期间那个来电还响不响，先收起来 */
  clearIncoming(): void
  /**
   * 接听。不带 callId 时接正在响的来电；带 callId 时接那个通话（安卓 App 在系统来电界面点了接听，
   * 网页可能还没收到 call.ringing）。同一个通话不管从哪里接、点几次都只 join 一次
   */
  accept(callId?: string): Promise<void>
  decline(): Promise<void>
  start(conversationId: string, kind: 'voice' | 'video'): Promise<void>
  hangUp(): Promise<void>
  setMinimized(minimized: boolean): void
  /**
   * 通话在服务器那边已经没我的事了（通话结束、我在别的设备上接了）：只收起界面，不调 leave
   * （调了会把别的设备上的我也算成离开）
   */
  ended(callId: string): void
  /**
   * 问服务器现在有没有电话在打给我，有就弹来电（连上 WebSocket 时调）。call.ringing 只推一次：
   * 点了「某某 来电」通知才打开的页面、断线期间来的电话，都靠这里补上
   */
  catchUpRinging(): Promise<void>
  /** 入场券过期后重连：重新 join 拿新的。只在连接已经断掉、入场券又过期时用（见 CallView 的重试） */
  rejoin(): Promise<void>
}

export const useCallStore = create<CallState>()((set, get) => ({
  incoming: null,
  current: null,
  accepting: null,

  // 正在接或已经在这个通话里（外壳的「接听」比 call.ringing 先到）：不再弹来电
  ring: (event) => {
    const s = get()
    if (s.accepting === event.callId || s.current?.joinInfo.callId === event.callId) return
    set({ incoming: event })
    clearTimeout(ringTimer)
    ringTimer = setTimeout(() => get().stopRinging(event.callId), LOCAL_RING_TIMEOUT_MS)
  },

  stopRinging: (callId) => {
    quietAt.set(callId, ++clock)
    set((s) => (s.incoming?.callId === callId ? { incoming: null } : s))
  },

  clearIncoming: () => set((s) => (s.incoming ? { incoming: null } : s)),

  async accept(callId = get().incoming?.callId) {
    if (!callId) return
    if (get().accepting === callId || get().current?.joinInfo.callId === callId) return
    const outdated = sinceReset()
    const my = ++latestJoin
    const then = ++clock
    quietAt.set(callId, then)
    set({ accepting: callId })
    try {
      // 已经在别的通话里：先挂掉那个
      if (get().current) await get().hangUp()
      const joinInfo = await joinCall(callId)
      if (outdated() || since(endedAt, callId, then)) return
      // 等的时候又接了（或打了）别的：那个为准，这个退出来
      if (my !== latestJoin) return leaveUnused(callId)
      set({ current: { joinInfo, minimized: false } })
    } catch {
      // 通话已经结束、满员或断网：来电窗口收起，不留在那里
    } finally {
      if (!outdated()) {
        set((s) => ({
          accepting: my === latestJoin ? null : s.accepting,
          incoming: s.incoming?.callId === callId ? null : s.incoming,
        }))
      }
    }
  },

  async decline() {
    const incoming = get().incoming
    if (!incoming) return
    quietAt.set(incoming.callId, ++clock)
    set({ incoming: null })
    try {
      await declineCall(incoming.callId)
    } catch {
      // 拒接失败（通话早结束了）也不用再显示
    }
  },

  async start(conversationId, kind) {
    const outdated = sinceReset()
    const my = ++latestJoin
    const then = clock
    const joinInfo = await startCall(conversationId, kind)
    if (outdated() || since(endedAt, joinInfo.callId, then)) return
    if (my !== latestJoin) return leaveUnused(joinInfo.callId)
    set((s) => ({
      current: { joinInfo, minimized: false },
      // 发起时会话里已有通话就是加入它：那个来电不用再响
      incoming: s.incoming?.callId === joinInfo.callId ? null : s.incoming,
    }))
  },

  async hangUp() {
    const current = get().current
    if (!current) return
    set({ current: null })
    try {
      await leaveCall(current.joinInfo.callId)
    } catch {
      // 离开失败（断网）：本地先收起，服务器那边靠 LiveKit 断开的通知收尾
    }
  },

  setMinimized: (minimized) => set((s) => (s.current ? { current: { ...s.current, minimized } } : s)),

  ended: (callId) => {
    endedAt.set(callId, ++clock)
    set((s) => (s.current?.joinInfo.callId === callId ? { current: null } : s))
  },

  async catchUpRinging() {
    const outdated = sinceReset()
    const then = clock
    let list
    try {
      list = await ringingCalls()
    } catch {
      return
    }
    if (outdated()) return
    // 页面在后台重连时不收：那时通知还是看到来电的唯一地方
    if (document.visibilityState === 'visible') void closeCallNotices()
    // 查的时候已经停响、接了、拒了的不算：这份名单是旧的
    const latest = list.find((c) => !since(quietAt, c.callId, then) && !since(endedAt, c.callId, then))
    // 已经有来电在响、或者正在通话里：不打断
    if (!latest || get().incoming || get().current) return
    get().ring(latest)
  },

  async rejoin() {
    const current = get().current
    if (!current) return
    const outdated = sinceReset()
    const joinInfo = await joinCall(current.joinInfo.callId)
    if (outdated()) return
    // 等请求的时候挂断了，或者换到别的通话了：新入场券不用
    set((s) => (s.current?.joinInfo.callId === joinInfo.callId ? { current: { ...s.current, joinInfo } } : s))
  },
}))

/** 接通了却用不上的通话：离开它，不然别人看到我一直在里面。正在接、已经在里面的（同一个通话）不动 */
function leaveUnused(callId: string) {
  const s = useCallStore.getState()
  if (s.accepting === callId || s.current?.joinInfo.callId === callId) return
  void leaveCall(callId).catch(() => undefined)
}

/** 通话状态是谁的 */
let owner: string | null = null

/** 退出登录：通话、来电、正在接听全清掉，不然下一个人登录时会接着上一个人的通话 */
export function resetCalls() {
  owner = null
  epoch++
  clearTimeout(ringTimer)
  endedAt.clear()
  quietAt.clear()
  useCallStore.setState({ incoming: null, current: null, accepting: null })
}

/** 知道登录的是谁了：和之前的不是同一个人（上一个人被请出去、没点退出）就清掉。叫几次都行 */
export function keepCallsFor(userId: string) {
  if (owner !== null && owner !== userId) resetCalls()
  owner = userId
}

/**
 * 收起通知中心里的「某某 来电」（浏览器推送，push-sw.js 弹的）：页面开着时还在响的电话由来电界面接手，
 * 已经接了、拒了的不该还挂着。没有 service worker（局域网 IP、桌面版）时什么都不做
 */
export async function closeCallNotices() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const notices = (await registration?.getNotifications()) ?? []
    for (const n of notices) {
      if ((n.data as { callId?: string } | null)?.callId) n.close()
    }
  } catch {
    // 浏览器不让读通知：留着，点了也只是打开会话
  }
}

/** LiveKit 入场券（JWT）是不是已经过期；读不出来当成没过期 */
export function tokenExpired(token: string, nowMs = Date.now()): boolean {
  try {
    const part = token.split('.')[1]
    if (!part) return false
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number }
    return typeof payload.exp === 'number' && payload.exp * 1000 <= nowMs
  } catch {
    return false
  }
}

/**
 * LiveKit 地址里的主机是 localhost / 127.0.0.1 而页面不是时，换成页面的主机名：
 * 开发时后端配的是 localhost，安卓模拟器（10.0.2.2）和局域网里的手机要连电脑
 */
export function livekitUrlFor(url: string, pageHost: string): string {
  if (pageHost === 'localhost' || pageHost === '127.0.0.1') return url
  return url.replace(/^(wss?:\/\/)(?:localhost|127\.0\.0\.1)(?=[:/]|$)/, `$1${pageHost}`)
}
