// 通话接口，见 docs/api/openapi.yaml 的 calls
import { useQuery } from '@tanstack/react-query'
import { api, post } from './client'
import type { ActiveCall, JoinInfo } from './types'

export const callKey = (conversationId: string) => ['call', conversationId]

/** 发起通话；会话里已经有通话就加入它。频道里不看 kind（一律是会议） */
export const startCall = (conversationId: string, kind: 'voice' | 'video') =>
  post<JoinInfo>(`/api/conversations/${conversationId}/calls`, { kind })

/** 接听或加入。同一台设备每个通话只调一次（再调服务器会当成「换了设备」） */
export const joinCall = (callId: string) => post<JoinInfo>(`/api/calls/${callId}/join`)

export const declineCall = (callId: string) => post<void>(`/api/calls/${callId}/decline`)

export const leaveCall = (callId: string) => post<void>(`/api/calls/${callId}/leave`)

/** 会话里进行中的通话；没有是 null（服务器回 204） */
export function useActiveCall(conversationId: string) {
  return useQuery({
    queryKey: callKey(conversationId),
    queryFn: async () => (await api<ActiveCall | undefined>(`/api/conversations/${conversationId}/calls/active`)) ?? null,
  })
}
