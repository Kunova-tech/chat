import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { meKey } from './account'
import { ApiError, api, del, patch, post, put } from './client'
import type { Department } from './types'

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
  /** 资料卡：主部门（中英文名）、电话，没填是 null；departments 是他在的所有部门，主部门在第一个 */
  department?: Department | null
  departments?: Department[]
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

/** enabled 为 false 时不查（只是超级管理员、不是公司管理员的人在管理后台里） */
export const useEmployees = (enabled = true) =>
  useQuery({ queryKey: employeesKey, queryFn: () => api<Employee[]>('/api/admin/employees'), enabled })

const employeePath = (id: string, tail = '') => `/api/admin/employees/${encodeURIComponent(id)}${tail}`

/** 员工详情「最近动态」的一条：管理员对他做了什么（管理记录），新的在前 */
export interface EmployeeActivity {
  action: string
  at: string
  actorId: string
  actorName: string
  /** 团队操作才有 */
  teamId?: string | null
}

/** 放在 ['admin', …] 下面：管理员做了什么操作以后跟着刷新（useAdminAction） */
export const useEmployeeActivity = (id: string) =>
  useQuery({
    queryKey: [...employeesKey, id, 'activity'],
    queryFn: () => api<EmployeeActivity[]>(employeePath(id, '/activity')),
  })

export const renameEmployee = (id: string, displayName: string) => patch<Employee>(employeePath(id), { displayName })

/** 改资料卡：两项一起交，空的是清空。departmentIds 的第一个是主部门 */
export const editEmployeeProfile = (id: string, profile: { departmentIds: string[]; phone: string }) =>
  put<Employee>(employeePath(id, '/profile'), profile)

export const disable = (id: string) => post<void>(employeePath(id, '/disable'))
/** 退出他所有设备，账号照常能用 */
export const signOutEmployee = (id: string) => post<void>(employeePath(id, '/sign-out'))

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

/** 管理后台「部门」页的一行：部门、图标、负责人和现在有几个人在里面（ADR-0026） */
export interface DepartmentRow extends Department {
  memberCount: number
  /** 部门图标，一个表情；没有是 null（画默认的楼） */
  icon: string | null
  /** 对上的 AIOS 部门（ADR-0042）：英文名就是 AIOS 的名字，这里改不了。只在 chat 有的是 null */
  aiosId?: string | null
  /** AIOS 已经删了它，因为里面还有人先留着 */
  aiosGone?: boolean
  /** 集团下面哪一家公司的部门（名字前面也带着它）；集团自己的、只在 chat 的是 null */
  aiosCompany?: string | null
}

export const departmentsKey = ['admin', 'departments'] as const

export const useDepartments = (enabled = true) =>
  useQuery({ queryKey: departmentsKey, queryFn: () => api<DepartmentRow[]>('/api/admin/departments'), enabled })

/** 中文名、英文名，空的当没填；至少要有一个。icon 空的是没有图标 */
export interface DepartmentNames {
  nameZh: string
  nameEn: string
  icon: string
}

export const createDepartment = (names: DepartmentNames) => post<DepartmentRow>('/api/admin/departments', names)

export const updateDepartment = (id: string, names: DepartmentNames) =>
  put<DepartmentRow>(`/api/admin/departments/${encodeURIComponent(id)}`, names)

/** 部门连着的频道（部门频道，V69） */
export interface DepartmentChannelLink {
  departmentId: string
  channelId: string
  channelName: string
  teamId: string
  teamName: string
  isDefault: boolean
  isPrivate: boolean
  /** 日报：各人的上班日到点（dailyReportAt）提醒部门里的人在这个频道写日报 */
  dailyReport: boolean
  /** 几点提醒，"HH:mm"，按收提醒的人自己的时区 */
  dailyReportAt: string
  /** 部门里不在这个频道里的人数：他们收不到日报提醒（不会自动加进去） */
  notInChannel: number
}

/** 能选的频道：每个团队的频道（不含话题、工作组） */
export interface DepartmentChannelOption {
  channelId: string
  name: string
  teamId: string
  teamName: string
  isDefault: boolean
  isPrivate: boolean
}

export const useDepartmentChannels = (enabled = true) =>
  useQuery({
    queryKey: ['admin', 'department-channels'],
    queryFn: () =>
      api<{ links: DepartmentChannelLink[]; options: DepartmentChannelOption[] }>('/api/admin/department-channels'),
    enabled,
  })

/** 给部门选频道（null 是取消）：只记下用哪个频道，不加人 */
export const linkDepartmentChannel = (id: string, channelId: string | null) =>
  put<{ link: DepartmentChannelLink | null }>(`/api/admin/departments/${encodeURIComponent(id)}/channel`, {
    channelId,
  })

/** 开关部门的日报（要先连部门频道） */
export const setDailyReport = (id: string, on: boolean, at?: string) =>
  put<DepartmentChannelLink>(`/api/admin/departments/${encodeURIComponent(id)}/daily-report`, at ? { on, at } : { on })

/** 把这些员工加进这个部门，原来的部门都还在 */
export const addToDepartment = (id: string, userIds: string[]) =>
  post<DepartmentRow>(`/api/admin/departments/${encodeURIComponent(id)}/members`, { userIds })

/** 从 from 这个部门移到 id，别的部门不动 */
export const moveToDepartment = (id: string, userIds: string[], from: string) =>
  post<DepartmentRow>(`/api/admin/departments/${encodeURIComponent(id)}/members`, { userIds, from })

/** 移出这个部门，别的部门还在；移出的是主部门时，剩下的第一个接上 */
export const removeFromDepartment = (id: string, userId: string) =>
  del<void>(`/api/admin/departments/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`)

/** 还有人的部门删不了：409 department_in_use */
export const deleteDepartment = (id: string) => del<void>(`/api/admin/departments/${encodeURIComponent(id)}`)
