import { useQuery } from '@tanstack/react-query'
import { api, post } from './client'

export interface CompanyInfo {
  code: string
  name: string
}

/** 公司 ID 的格式，和服务器一样：小写字母、数字和 -，2 到 20 个字，不能以 - 开头 */
export const COMPANY_CODE = /^[a-z0-9][a-z0-9-]{1,19}$/

/** 按公司 ID 查公司名字（申请页和「申请账号」页共用一份缓存）。公司不存在或已停用是 404 */
export const companyQuery = (code: string) => ({
  queryKey: ['company', code],
  queryFn: () => api<CompanyInfo>(`/api/companies/${encodeURIComponent(code)}`),
  retry: false,
  staleTime: 60_000,
})

/** 申请页显示的公司名字。公司不存在或已停用是 404，页面显示「链接无效」 */
export function useCompany(code: string) {
  return useQuery(companyQuery(code))
}

/** 申请加入公司：不填密码，等管理员审核 */
export const apply = (
  code: string,
  body: { displayName: string; email: string; locale: 'zh-CN' | 'en'; policyVersion: string },
) => post<void>(`/api/companies/${encodeURIComponent(code)}/applications`, body)
