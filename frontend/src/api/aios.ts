import { useQuery } from '@tanstack/react-query'
import { api, del, put } from './client'

/** 跟着 AIOS 的哪个集团或公司。problem 是现在拿不到名单的原因，拿得到是 null */
export interface AiosLink {
  entityId: string
  entityName: string
  lastOkAt: string
  problem: string | null
}

/** 本公司的部门跟不跟着 AIOS（ADR-0042） */
export interface AiosState {
  /** 能连接、改对照表、停止：只有超级管理员，而且服务器上填好了 AIOS */
  canManage: boolean
  /** AIOS 的组织架构页，没填 AIOS 时是 null */
  page: string | null
  link: AiosLink | null
}

export interface AiosDepartment {
  id: string
  parentId: string | null
  name: string
}

/** AIOS 里的一个集团（group）或公司（company）和它在用的部门 */
export interface AiosEntity {
  id: string
  type: string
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

/** 对照表用的：现在去 AIOS 拿一份名单 */
export const useAiosCatalog = () =>
  useQuery({
    queryKey: ['admin', 'aios', 'departments'],
    queryFn: () => api<{ entities: AiosEntity[] }>('/api/admin/aios/departments'),
    retry: false,
  })

/** 开始跟着，或者改对照表。没写的部门是「只在 chat」 */
export const startAios = (entityId: string, matches: { departmentId: string; aiosId: string }[]) =>
  put<AiosState>('/api/admin/aios', { entityId, matches })

/** 不跟了：部门、名字和里面的人都留着 */
export const stopAios = () => del<void>('/api/admin/aios')
