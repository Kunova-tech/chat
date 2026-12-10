import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, del, post } from './client'
import { isStale, type MailResult } from './admin'

/** 「公司」页的一家公司：只有名字和人数，看不到员工和聊天 */
export interface PlatformCompany {
  id: string
  name: string
  /** 员工数（启用的和停用的） */
  employeeCount: number
  /** 能用的管理员数 */
  adminCount: number
  createdAt: string
  disabled: boolean
  /** 超级管理员自己所在的公司（不能停用） */
  own: boolean
}

/** 公司的一个管理员：超级管理员只看得到名字、邮箱、状态、换没换过自己的密码 */
export interface CompanyAdmin {
  id: string
  displayName: string
  email: string
  status: 'active' | 'disabled'
  /** false 是还在用临时密码，可以重发 */
  passwordSet: boolean
  lastSignInAt: string | null
  createdAt: string
  /** 超级管理员：不能在「公司」页取消他的管理员 */
  platformAdmin: boolean
}

export interface CreatedCompany {
  company: PlatformCompany
  admin: CompanyAdmin
  mailSent: boolean
}

export interface NewAdmin {
  admin: CompanyAdmin
  mailSent: boolean
}

export interface CreateCompanyBody {
  name: string
  adminName: string
  adminEmail: string
  adminPhone: string
  adminDepartment: string
}

export interface AddAdminBody {
  displayName: string
  email: string
  phone: string
  department: string
}

export const companiesKey = ['platform', 'companies'] as const
export const companyAdminsKey = (companyId: string) => ['platform', 'admins', companyId] as const

const companyPath = (id: string, tail = '') => `/api/platform/companies/${encodeURIComponent(id)}${tail}`

export const useCompanies = () =>
  useQuery({ queryKey: companiesKey, queryFn: () => api<PlatformCompany[]>('/api/platform/companies') })

export const useCompanyAdmins = (companyId: string) =>
  useQuery({ queryKey: companyAdminsKey(companyId), queryFn: () => api<CompanyAdmin[]>(companyPath(companyId, '/admins')) })

/** 开公司，同时建它的第一个管理员：系统把临时密码发到管理员的邮箱 */
export const createCompany = (body: CreateCompanyBody) => post<CreatedCompany>('/api/platform/companies', body)

/** 停用公司：这家公司的人都不能登录，所有设备马上退出。公司不能删，只能停用 */
export const disableCompany = (id: string) => post<void>(companyPath(id, '/disable'))

export const enableCompany = (id: string) => post<void>(companyPath(id, '/enable'))

/** 永久删除公司（要先停用）：里面所有的人、团队、聊天、文件都删掉，不能撤销 */
export const deleteCompany = (id: string) => del(companyPath(id))

/** 给公司再加一个管理员（新账号，发临时密码） */
export const addCompanyAdmin = (companyId: string, body: AddAdminBody) =>
  post<NewAdmin>(companyPath(companyId, '/admins'), body)

/** 还没换过密码的管理员：重发临时密码（旧的作废） */
/** 取消这家公司的一个管理员（变回普通员工，账号留着） */
export const removeCompanyAdmin = (companyId: string, userId: string) =>
  del(companyPath(companyId, `/admins/${encodeURIComponent(userId)}`))

export const sendAdminTempPassword = (companyId: string, userId: string) =>
  post<MailResult>(companyPath(companyId, `/admins/${encodeURIComponent(userId)}/send-temp-password`))

/** 「公司」页的操作：成功后公司列表、管理员列表都重新拉；失败是 404、409（多半是状态变了）也重新拉 */
export function usePlatformAction<TArg, TResult>(fn: (arg: TArg) => Promise<TResult>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: () => client.invalidateQueries({ queryKey: ['platform'] }),
    onError: (error) => {
      if (isStale(error)) void client.invalidateQueries({ queryKey: ['platform'] })
    },
  })
}
