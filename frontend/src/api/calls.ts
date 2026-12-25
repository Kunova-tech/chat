// 通话接口，见 docs/api/openapi.yaml 的 calls
import { useQuery } from '@tanstack/react-query'
import { api, post } from './client'
import type { ActiveCall, JoinInfo, RingingCall } from './types'

export const callKey = (conversationId: string) => ['call', conversationId]

/** 发起通话；会话里已经有通话就加入它。频道里不看 kind（一律是会议） */
export const startCall = (conversationId: string, kind: 'voice' | 'video') =>
  post<JoinInfo>(`/api/conversations/${conversationId}/calls`, { kind })

/** 接听或加入。同一台设备每个通话只调一次（再调服务器会当成「换了设备」） */
export const joinCall = (callId: string) => post<JoinInfo>(`/api/calls/${callId}/join`)

export const declineCall = (callId: string) => post<void>(`/api/calls/${callId}/decline`)

export const leaveCall = (callId: string) => post<void>(`/api/calls/${callId}/leave`)

/**
 * 关掉、刷新网页时告诉服务器我走了：页面没了请求也会发完（keepalive）。
 * 不说的话，私聊里服务器当成断线，对方要对着「正在重连」等 30 秒
 */
export const leaveCallOnUnload = (callId: string) =>
  void api<void>(`/api/calls/${callId}/leave`, { method: 'POST', keepalive: true }).catch(() => undefined)

/** 正在打给我的电话，新的在前（页面刚打开、断线重连后补上漏了的 call.ringing） */
export const ringingCalls = () => api<RingingCall[]>('/api/calls/ringing')

/** 会话里进行中的通话；没有是 null（服务器回 204） */
export function useActiveCall(conversationId: string) {
  return useQuery({
    queryKey: callKey(conversationId),
    queryFn: async () => (await api<ActiveCall | undefined>(`/api/conversations/${conversationId}/calls/active`)) ?? null,
  })
}

/**
 * 只看缓存、不发请求的进行中通话（会话列表每一行都用，不能每行一个请求）。
 * 缓存由 call.* 推送事件和打开会话时的 useActiveCall 填
 */
export function useCachedActiveCall(conversationId: string) {
  return useQuery({
    queryKey: callKey(conversationId),
    queryFn: async () => (await api<ActiveCall | undefined>(`/api/conversations/${conversationId}/calls/active`)) ?? null,
    enabled: false,
  })
}
