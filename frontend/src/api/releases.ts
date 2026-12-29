// 更新内容：每一轮更新一版，超级管理员在「管理 → 更新内容」写，发布后每个人的铃铛里多一条。见 docs/api/openapi.yaml 的 releases
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, del, post, put } from './client'

/** 这一版的号加哪一段：大改版 / 新功能 / 小修复 */
export type ReleaseLevel = 'big' | 'feature' | 'fix'

/** 一篇更新。正文是只有几种标签的 HTML（releases/richText.tsx）；小标题、结束语没写时显示默认的那句。草稿可以没写完 */
export interface ReleaseContent {
  title: string | null
  section: string | null
  body: string | null
  closing: string | null
  titleEn: string | null
  sectionEn: string | null
  bodyEn: string | null
  closingEn: string | null
}

export interface Release {
  id: string
  version: string
  publishedAt: string
  /** 我读没读。来公司之前发的算读过 */
  read: boolean
  /** 谁发布的，只有写更新的页面才给 */
  publisher: string | null
  content: ReleaseContent
}

export interface ReleaseBoard {
  draft: { content: ReleaseContent; level: ReleaseLevel; updatedAt: string } | null
  published: Release[]
}

export const releasesKey = ['releases'] as const
export const releaseBoardKey = ['platform', 'releases'] as const

/** 发布过的，新的在前。第一个的版本号就是「现在的版本」。有变化时服务器推 releases.changed */
export const useReleases = () => useQuery({ queryKey: releasesKey, queryFn: () => api<Release[]>('/api/releases'), staleTime: 60_000 })

/** 铃铛上的数字。接口出错当作 0 */
export const useUnreadReleases = () => useReleases().data?.filter((r) => r.read === false).length ?? 0

export const useReleaseBoard = () =>
  useQuery({ queryKey: releaseBoardKey, queryFn: () => api<ReleaseBoard>('/api/platform/releases') })

interface Body {
  content: ReleaseContent
  level: ReleaseLevel
}

export const saveReleaseDraft = (body: Body) => put<ReleaseBoard>('/api/platform/releases/draft', body)
/** version 是页面上看到的号；别人刚发过、号变了就是 409 release_version_changed */
export const publishRelease = (body: Body & { version: string }) => post<Release>('/api/platform/releases', body)
export const editRelease = (id: string, body: Body) => put<Release>(`/api/platform/releases/${encodeURIComponent(id)}`, body)
export const deleteRelease = (id: string) => del<void>(`/api/platform/releases/${encodeURIComponent(id)}`)

/** 标成读过（不给 id 就是全部）：先改本机的，再告诉服务器，没成功就重新拉 */
export function readReleases(client: QueryClient, id?: string) {
  const list = client.getQueryData<Release[]>(releasesKey)
  if (!list?.some((r) => !r.read && (!id || r.id === id))) return
  client.setQueryData<Release[]>(releasesKey, list.map((r) => (!id || r.id === id ? { ...r, read: true } : r)))
  void post<void>(id ? `/api/releases/${encodeURIComponent(id)}/read` : '/api/releases/read-all').catch(() =>
    client.invalidateQueries({ queryKey: releasesKey }),
  )
}
