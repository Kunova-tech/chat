import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { meKey } from './account'
import { ApiError, api, del, patch, post, put } from './client'

export interface Application {
  id: string
  displayName: string
  email: string
  locale: 'zh-CN' | 'en'
  appliedAt: string
  /** 按真名建议的用户名（@ 前面那段）；真名里没有英文字母时是 null */
  suggestedUsername: string | null
}

export interface Employee {
  id: string
  displayName: string
  /** 完整的登录名 hms@kunzz；老账号还没有用户名是 null */
  username: string | null
  email: string
  status: 'active' | 'disabled'
  superadmin: boolean
  mustChangePassword: boolean
  lastSignInAt: string | null
  createdAt: string
  /** 头像照片地址；没有照片是 null */
  avatarUrl: string | null
}

export interface UsernameCheck {
  valid: boolean
  available: boolean
}

export interface Approved {
  userId: string
  username: string
  mailSent: boolean
}

export interface MailResult {
  mailSent: boolean
}

export const applicationsKey = ['admin', 'applications'] as const
export const employeesKey = ['admin', 'employees'] as const

export const useApplications = () =>
  useQuery({ queryKey: applicationsKey, queryFn: () => api<Application[]>('/api/admin/applications') })

export const useEmployees = () =>
  useQuery({ queryKey: employeesKey, queryFn: () => api<Employee[]>('/api/admin/employees') })

/** 批准前查用户名（@ 前面那段）。signal 用来丢掉过时的请求 */
export const checkUsername = (username: string, signal?: AbortSignal) =>
  api<UsernameCheck>(`/api/admin/usernames/check?username=${encodeURIComponent(username)}`, { signal })

export const approve = (id: string, username: string) =>
  post<Approved>(`/api/admin/applications/${encodeURIComponent(id)}/approve`, { username })

export const reject = (id: string) => post<void>(`/api/admin/applications/${encodeURIComponent(id)}/reject`)

export const editApplication = (id: string, body: { displayName?: string; email?: string }) =>
  patch<Application>(`/api/admin/applications/${encodeURIComponent(id)}`, body)

const employeePath = (id: string, tail = '') => `/api/admin/employees/${encodeURIComponent(id)}${tail}`

export const renameEmployee = (id: string, displayName: string) => patch<Employee>(employeePath(id), { displayName })

export const resendPassword = (id: string) => post<MailResult>(employeePath(id, '/resend-password'))

export const disable = (id: string) => post<void>(employeePath(id, '/disable'))

export const enable = (id: string) => post<void>(employeePath(id, '/enable'))

/** 给老账号补用户名（@ 前面那段） */
export const assignUsername = (id: string, username: string) =>
  put<{ username: string; mailSent: boolean }>(employeePath(id, '/username'), { username })

export const setSuperadmin = (id: string, superadmin: boolean) => put<void>(employeePath(id, '/superadmin'), { superadmin })

/** 删掉员工不合适的头像照片，他的头像变回名字缩写（记进操作记录） */
export const deleteEmployeeAvatar = (id: string) => del(employeePath(id, '/avatar'))

/** 404 或 409：这一行多半已经被别人处理过、或者状态变了，列表要重新拉，不然过时的那一行还留着 */
export const isStale = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.status === 409)

/**
 * 管理操作：成功后让申请和员工两个列表重新拉（批准会同时影响两边），也重新问一次「你是谁」
 * （改的可能是自己的真名或用户名，个人资料页要跟着变）。失败是 404、409 时也重新拉列表
 */
export function useAdminAction<TArg, TResult>(fn: (arg: TArg) => Promise<TResult>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: meKey })
      return client.invalidateQueries({ queryKey: ['admin'] })
    },
    onError: (error) => {
      if (isStale(error)) void client.invalidateQueries({ queryKey: ['admin'] })
    },
  })
}
