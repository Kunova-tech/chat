import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { meKey } from './account'
import { ApiError, api, del, patch, post, put } from './client'

export interface Employee {
  id: string
  displayName: string
  email: string
  status: 'active' | 'disabled'
  superadmin: boolean
  /** 换成了自己的密码；false 是还在用管理员发的临时密码（或者老账号从没设过密码） */
  passwordSet: boolean
  lastSignInAt: string | null
  createdAt: string
  /** 头像照片地址；没有照片是 null */
  avatarUrl: string | null
  /** 资料卡：部门、电话，没填是 null */
  department?: string | null
  phone?: string | null
  /** 超级管理员：不能在这里停用、删除、取消管理员、改邮箱（服务器回 409 cannot_target_platform_admin） */
  platformAdmin?: boolean
}

export interface MailResult {
  mailSent: boolean
}

/** 添加员工、改邮箱：回新的员工信息和邮件有没有发出去 */
export interface EmployeeMail {
  employee: Employee
  mailSent: boolean
}

export const employeesKey = ['admin', 'employees'] as const

export const useEmployees = () =>
  useQuery({ queryKey: employeesKey, queryFn: () => api<Employee[]>('/api/admin/employees') })

const employeePath = (id: string, tail = '') => `/api/admin/employees/${encodeURIComponent(id)}${tail}`

export const renameEmployee = (id: string, displayName: string) => patch<Employee>(employeePath(id), { displayName })

/** 改资料卡：两项一起交，空的是清空 */
export const editEmployeeProfile = (id: string, profile: { department: string; phone: string }) =>
  put<Employee>(employeePath(id, '/profile'), profile)

export const disable = (id: string) => post<void>(employeePath(id, '/disable'))

export const enable = (id: string) => post<void>(employeePath(id, '/enable'))

/**
 * 管理员添加员工：建好就是能用的账号，系统把临时密码发到他的邮箱，第一次登录要换成自己的密码。电话、部门可以空着。
 * 不传语言：新账号的界面语言是中文（接口还认 locale，是给旧版本用的）
 */
export const addEmployee = (body: { displayName: string; email: string; phone: string; department: string }) =>
  post<EmployeeMail>('/api/admin/employees', body)

/** 改登录邮箱（谁的都能改，包括停用的和自己的） */
export const changeEmployeeEmail = (id: string, email: string) => put<EmployeeMail>(employeePath(id, '/email'), { email })

/** 还没换过密码的重发临时密码（旧的作废），换过的发重设密码链接（不清密码、不踢下线） */
export const sendPasswordLink = (id: string) => post<MailResult>(employeePath(id, '/send-password-link'))

export const setSuperadmin = (id: string, superadmin: boolean) => put<void>(employeePath(id, '/superadmin'), { superadmin })

/** 超级管理员把自己公司的一个员工设为（或取消）超级管理员：能开公司、停用公司、给各家公司加管理员 */
export const setPlatformAdmin = (id: string, on: boolean) => {
  const path = `/api/platform/super-admins/${encodeURIComponent(id)}`
  return on ? put<void>(path, {}) : del(path)
}

/** 删掉员工不合适的头像照片，他的头像变回名字缩写（记进操作记录） */
export const deleteEmployeeAvatar = (id: string) => del(employeePath(id, '/avatar'))

/** 删除员工，不能撤销：退出团队、频道和小群，发过的消息留着，名字显示成 Deleted user，原来的邮箱可以再用 */
export const deleteEmployee = (id: string) => del(employeePath(id))

/** 404 或 409：这一行多半已经被别人处理过、或者状态变了，列表要重新拉，不然过时的那一行还留着 */
export const isStale = (error: unknown) => error instanceof ApiError && (error.status === 404 || error.status === 409)

/**
 * 管理操作：成功后让管理后台的列表重新拉，也重新问一次「你是谁」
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
