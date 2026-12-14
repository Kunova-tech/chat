// 通话状态：谁在打进来（incoming）、我正在哪个通话里（current）。界面在 IncomingCall 和（任务 6 的）CallView
import { create } from 'zustand'
import { declineCall, joinCall, leaveCall, startCall } from '../api/calls'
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

  stopRinging: (callId) => set((s) => (s.incoming?.callId === callId ? { incoming: null } : s)),

  clearIncoming: () => set((s) => (s.incoming ? { incoming: null } : s)),

  async accept(callId = get().incoming?.callId) {
    if (!callId) return
    if (get().accepting === callId || get().current?.joinInfo.callId === callId) return
    set({ accepting: callId })
    try {
      // 已经在别的通话里：先挂掉那个
      if (get().current) await get().hangUp()
      const joinInfo = await joinCall(callId)
      set({ current: { joinInfo, minimized: false } })
    } catch {
      // 通话已经结束、满员或断网：来电窗口收起，不留在那里
    } finally {
      set((s) => ({ accepting: null, incoming: s.incoming?.callId === callId ? null : s.incoming }))
    }
  },

  async decline() {
    const incoming = get().incoming
    if (!incoming) return
    set({ incoming: null })
    try {
      await declineCall(incoming.callId)
    } catch {
      // 拒接失败（通话早结束了）也不用再显示
    }
  },

  async start(conversationId, kind) {
    const joinInfo = await startCall(conversationId, kind)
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

  ended: (callId) => set((s) => (s.current?.joinInfo.callId === callId ? { current: null } : s)),

  async rejoin() {
    const current = get().current
    if (!current) return
    const joinInfo = await joinCall(current.joinInfo.callId)
    // 等请求的时候挂断了，或者换到别的通话了：新入场券不用
    set((s) => (s.current?.joinInfo.callId === joinInfo.callId ? { current: { ...s.current, joinInfo } } : s))
  },
}))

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
