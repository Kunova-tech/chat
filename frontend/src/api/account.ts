import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api, patch, post } from './client'
import type { Me, Theme } from './types'
import { disablePush } from '../notifications/push'

export const meKey = ['me'] as const

/** 等服务器回答「你是谁」最多等这么久；服务器卡住时不要让页面一直转圈 */
const ME_TIMEOUT_MS = 15_000

/** 当前用户。没登录时 data 是 null，不算错误；服务器出错或没回答时是 error，页面显示「连不上服务器」 */
export function useMe() {
  return useQuery({
    queryKey: meKey,
    queryFn: async () => {
      try {
        const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ME_TIMEOUT_MS) : undefined
        return await api<Me>('/api/me', { signal })
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
    staleTime: 60_000,
    retry: false,
  })
}

export function usePolicyVersion() {
  return useQuery({
    queryKey: ['policy'],
    queryFn: () => api<{ version: string }>('/api/privacy/policy'),
    staleTime: Infinity,
  })
}

export interface RegisterInput {
  email: string
  password: string
  displayName: string
  policyVersion: string
  locale: 'zh-CN' | 'en'
  next?: string
}

export const register = (input: RegisterInput) => post<void>('/api/auth/register', input)
export const resendVerification = (email: string) => post<void>('/api/auth/resend-verification', { email })
export const forgotPassword = (email: string) => post<void>('/api/auth/password/forgot', { email })
export const resetPassword = (token: string, password: string) =>
  post<void>('/api/auth/password/reset', { token, password })

/** 登录、验证邮箱成功后把用户放进缓存，页面马上知道已登录 */
function useSignedIn() {
  const client = useQueryClient()
  return (me: Me) => {
    client.setQueryData(meKey, me)
    void client.invalidateQueries({ queryKey: ['teams'] })
  }
}

export function useLogin() {
  const signedIn = useSignedIn()
  return useMutation({
    mutationFn: (input: { email: string; password: string }) => post<Me>('/api/auth/login', input),
    onSuccess: signedIn,
  })
}

export function useVerifyEmail() {
  const signedIn = useSignedIn()
  return useMutation({
    mutationFn: (token: string) => post<Me>('/api/auth/verify-email', { token }),
    onSuccess: signedIn,
  })
}

export function useLogout() {
  const client = useQueryClient()
  return useMutation({
    // 先取消这台设备的通知，不然下一个用这台电脑的人会收到你的消息推送
    mutationFn: async () => {
      await disablePush()
      await post<void>('/api/auth/logout')
    },
    onSettled: () => {
      client.clear()
      client.setQueryData(meKey, null)
    },
  })
}

export function useUpdateMe() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: Partial<{ displayName: string; locale: 'zh-CN' | 'en'; theme: Theme }>) =>
      patch<Me>('/api/me', input),
    onSuccess: (me) => client.setQueryData(meKey, me),
  })
}

export function useAcceptPolicy() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (policyVersion: string) => post<void>('/api/me/consents', { policyVersion }),
    onSuccess: () => client.invalidateQueries({ queryKey: meKey }),
  })
}
