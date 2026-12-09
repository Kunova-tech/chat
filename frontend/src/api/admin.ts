import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { meKey } from './account'
import { ApiError, api, del, patch, post, put } from './client'

export interface Application {
  id: string
  displayName: string
  email: string
  locale: 'zh-CN' | 'en'
  appliedAt: string
}

export interface Employee {
  id: string
  displayName: string
  email: string
  status: 'active' | 'disabled'
  superadmin: boolean
  /** 设过密码了；false 是还在等他点设置密码的链接 */
  passwordSet: boolean
  lastSignInAt: string | null
  createdAt: string
  /** 头像照片地址；没有照片是 null */
  avatarUrl: string | null
  /** 资料卡：部门、职位、电话，没填是 null */
  department?: string | null
  jobTitle?: string | null
  phone?: string | null
}

export interface Approved {
  userId: string
  mailSent: boolean
}

export interface MailResult {
  mailSent: boolean
}

/** 添加员工、改邮箱：回新的员工信息和邮件有没有发出去 */
export interface EmployeeMail {
  employee: Employee
  mailSent: boolean
}

export const applicationsKey = ['admin', 'applications'] as const
export const employeesKey = ['admin', 'employees'] as const

export const useApplications = () =>
  useQuery({ queryKey: applicationsKey, queryFn: () => api<Application[]>('/api/admin/applications') })

export const useEmployees = () =>
  useQuery({ queryKey: employeesKey, queryFn: () => api<Employee[]>('/api/admin/employees') })

/** 批准不用填东西：账号建好，系统发设置密码的链接 */
export const approve = (id: string) => post<Approved>(`/api/admin/applications/${encodeURIComponent(id)}/approve`)

export const reject = (id: string) => post<void>(`/api/admin/applications/${encodeURIComponent(id)}/reject`)

export const editApplication = (id: string, body: { displayName?: string; email?: string }) =>
  patch<Application>(`/api/admin/applications/${encodeURIComponent(id)}`, body)

const employeePath = (id: string, tail = '') => `/api/admin/employees/${encodeURIComponent(id)}${tail}`

export const renameEmployee = (id: string, displayName: string) => patch<Employee>(employeePath(id), { displayName })

/** 改资料卡：三项一起交，空的是清空 */
export const editEmployeeProfile = (id: string, profile: { department: string; jobTitle: string; phone: string }) =>
  put<Employee>(employeePath(id, '/profile'), profile)

export const disable = (id: string) => post<void>(employeePath(id, '/disable'))

export const enable = (id: string) => post<void>(employeePath(id, '/enable'))

/** 管理员直接添加员工：建好就是能用的账号、没有密码，系统发设置密码的链接 */
export const addEmployee = (body: { displayName: string; email: string; locale: 'zh-CN' | 'en' }) =>
  post<EmployeeMail>('/api/admin/employees', body)

/** 改登录邮箱（谁的都能改，包括停用的和自己的） */
export const changeEmployeeEmail = (id: string, email: string) => put<EmployeeMail>(employeePath(id, '/email'), { email })

/** 发设置密码的链接：没设过密码的重发设置链接，设过的发重设链接（不清密码、不踢下线） */
export const sendPasswordLink = (id: string) => post<MailResult>(employeePath(id, '/send-password-link'))

export const setSuperadmin = (id: string, superadmin: boolean) => put<void>(employeePath(id, '/superadmin'), { superadmin })

/** 删掉员工不合适的头像照片，他的头像变回名字缩写（记进操作记录） */
export const deleteEmployeeAvatar = (id: string) => del(employeePath(id, '/avatar'))

/** 删除员工，不能撤销：退出团队、频道和小群，发过的消息留着，名字显示成 Deleted user，原来的邮箱可以再用 */
export const deleteEmployee = (id: string) => del(employeePath(id))

/** 404 或 409：这一行多半已经被别人处理过、或者状态变了，列表要重新拉，不然过时的那一行还留着 */
export const isStale = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.status === 409)

/**
 * 管理操作：成功后让申请和员工两个列表重新拉（批准会同时影响两边），也重新问一次「你是谁」
 * （改的可能是自己的真名或邮箱，个人资料页要跟着变）。失败是 404、409 时也重新拉列表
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
