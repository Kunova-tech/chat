import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, patch, post, put } from './client'
import { isStale, type Employee, type MailResult } from './admin'

export interface PlatformCompany {
  id: string
  /** 公司 ID，登录名 @ 后面那段 */
  code: string
  name: string
  employeeCount: number
  pendingCount: number
  disabled: boolean
}

export interface NewSuperadmin {
  userId: string
  username: string
  mailSent: boolean
}

export interface CreatedCompany {
  company: PlatformCompany
  admin: NewSuperadmin
}

/** 选人时用：不给邮箱 */
export interface EmployeeChoice {
  id: string
  displayName: string
  username: string | null
}

export interface CreateCompanyBody {
  code: string
  name: string
  adminName: string
  adminEmail: string
  /** 不填就由服务器按真名建议 */
  adminUsername?: string
  locale: 'zh-CN' | 'en'
}

export interface NewSuperadminBody {
  displayName: string
  email: string
  username?: string
  locale: 'zh-CN' | 'en'
}

/** 公司 ID 的格式（和服务器一样），定义在 companies.ts，申请账号页也用 */
export { COMPANY_CODE } from './companies'
/** 用户名（@ 前面那段） */
export const USERNAME = /^[a-z0-9]{2,20}$/

export const companiesKey = ['platform', 'companies'] as const
export const superadminsKey = (companyId: string) => ['platform', 'superadmins', companyId] as const

const companyPath = (id: string, tail = '') => `/api/platform/companies/${encodeURIComponent(id)}${tail}`
const superadminPath = (id: string, userId: string, tail = '') =>
  companyPath(id, `/superadmins/${encodeURIComponent(userId)}${tail}`)

export const useCompanies = () =>
  useQuery({ queryKey: companiesKey, queryFn: () => api<PlatformCompany[]>('/api/platform/companies') })

export const useSuperadmins = (companyId: string) =>
  useQuery({
    queryKey: superadminsKey(companyId),
    queryFn: () => api<Employee[]>(companyPath(companyId, '/superadmins')),
  })

/** 选人搜索：空的搜索词不发请求。每个搜索词一份缓存，晚到的旧结果不会盖掉新的 */
export const useEmployeeSearch = (companyId: string, q: string) =>
  useQuery({
    queryKey: ['platform', 'employees', companyId, q],
    queryFn: () => api<EmployeeChoice[]>(companyPath(companyId, `/employees?q=${encodeURIComponent(q)}`)),
    enabled: q !== '',
  })

export const createCompany = (body: CreateCompanyBody) => post<CreatedCompany>('/api/platform/companies', body)

export const disableCompany = (id: string) => post<void>(companyPath(id, '/disable'))

export const enableCompany = (id: string) => post<void>(companyPath(id, '/enable'))

export const createSuperadmin = (companyId: string, body: NewSuperadminBody) =>
  post<NewSuperadmin>(companyPath(companyId, '/superadmins'), body)

export const designateSuperadmin = (companyId: string, userId: string) =>
  put<void>(superadminPath(companyId, userId), {})

/** 只改邮箱，不发邮件；改完要再点重发才把登录信息发过去 */
export const changeSuperadminEmail = (companyId: string, userId: string, email: string) =>
  patch<Employee>(superadminPath(companyId, userId), { email })

export const resendSuperadminPassword = (companyId: string, userId: string) =>
  post<MailResult>(superadminPath(companyId, userId, '/resend-password'))

/** 平台操作：成功后公司列表、超级管理员列表都重新拉；失败是 404、409（多半是状态变了）也重新拉 */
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
