import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api } from './client'
import type { Person } from './types'

/** 一次最多查多少个 id（服务器的上限）。再多网址会太长，容易被代理或服务器拒绝 */
const IDS_PER_REQUEST = 100

/** 找同事：名字或邮箱包含 query 的在职同事，不含自己。开聊天、往团队里加人时用。limit 默认 20，最多 50 */
export function useColleagues(query: string, enabled = true, limit = 20) {
  const q = query.trim()
  return useQuery({
    queryKey: ['users', q, limit],
    queryFn: () => api<Person[]>(`/api/users?query=${encodeURIComponent(q)}&limit=${limit}`),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/**
 * 按 id 查人的名字、头像和是不是还在职（显示聊天成员用）。停用的人只要和我同在某个会话里也查得到。
 * 人多时分几次查；id 一样（不管顺序）就用同一份缓存。id 变多时先显示上一份，不闪
 */
export function usePeople(ids: string[]) {
  const sorted = [...new Set(ids)].sort()
  return useQuery({
    queryKey: ['users', 'ids', sorted.join(',')],
    queryFn: async () => {
      const chunks: string[][] = []
      for (let i = 0; i < sorted.length; i += IDS_PER_REQUEST) chunks.push(sorted.slice(i, i + IDS_PER_REQUEST))
      const pages = await Promise.all(chunks.map((chunk) => api<Person[]>(`/api/users?ids=${chunk.join(',')}`)))
      return pages.flat()
    },
    enabled: sorted.length > 0,
    placeholderData: keepPreviousData,
  })
}
