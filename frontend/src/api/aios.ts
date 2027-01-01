import { useQuery } from '@tanstack/react-query'
import { api, put } from './client'

/** 本公司连着的那个集团或公司。problem 是现在拿不到名单的原因，拿得到是 null */
export interface AiosLink {
  entityName: string
  lastOkAt: string
  problem: string | null
}

/** 本公司的部门跟不跟着 AIOS（ADR-0042）。连上、断开在「所有公司」（api/platform.ts） */
export interface AiosState {
  /** AIOS 的组织架构页，没连着时是 null */
  page: string | null
  link: AiosLink | null
}

export interface AiosDepartment {
  id: string
  /** 它在 chat 里该叫的：集团下面那几家公司的部门前面带着公司名 */
  name: string
  /** 集团下面哪一家公司的；集团自己的是 null */
  company: string | null
  /** 上一级部门的名字 */
  parent: string | null
}

/** 本公司连着的那个集团或公司，和它在用的部门 */
export interface AiosEntity {
  name: string
  departments: AiosDepartment[]
}

/** 连着时服务器每分钟更新一次，开着页面就跟着问一次 */
export const useAios = (enabled = true) =>
  useQuery({
    queryKey: ['admin', 'aios'],
    queryFn: () => api<AiosState>('/api/admin/aios'),
    enabled,
    refetchInterval: (query) => (query.state.data?.link ? 60_000 : false),
  })

/** 对照表用的：现在去 AIOS 拿一份自己那一家的名单 */
export const useAiosCatalog = () =>
  useQuery({
    queryKey: ['admin', 'aios', 'departments'],
    queryFn: () => api<AiosEntity>('/api/admin/aios/departments'),
    retry: false,
  })

/** 改对照表。没写的部门是「只在 chat」 */
export const matchAios = (matches: { departmentId: string; aiosId: string }[]) => put<AiosState>('/api/admin/aios', { matches })
