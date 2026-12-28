// 更新内容：每一轮更新一版，超级管理员在「管理 → 更新内容」写，发布后每个人的「动态」里多一条。见 docs/api/openapi.yaml 的 releases
import { useQuery } from '@tanstack/react-query'
import { api, post, put } from './client'

/** 新增 / 优化 / 修复 */
export type ReleaseTag = 'new' | 'better' | 'fixed'
export const RELEASE_TAGS: ReleaseTag[] = ['new', 'better', 'fixed']

/** 存着的草稿里标题可以还没写；说明、英文可以不写 */
export interface ReleaseItem {
  tag: ReleaseTag
  title: string | null
  detail: string | null
  titleEn: string | null
  detailEn: string | null
}

export interface Release {
  id: string
  version: string
  publishedAt: string
  items: ReleaseItem[]
}

export interface ReleaseBoard {
  draft: { items: ReleaseItem[]; big: boolean; updatedAt: string } | null
  published: Release[]
}

export const releasesKey = ['releases'] as const
export const releaseBoardKey = ['platform', 'releases'] as const

/** 发布过的，新的在前。第一个的版本号就是「现在的版本」 */
export const useReleases = () => useQuery({ queryKey: releasesKey, queryFn: () => api<Release[]>('/api/releases') })

export const useReleaseBoard = () =>
  useQuery({ queryKey: releaseBoardKey, queryFn: () => api<ReleaseBoard>('/api/platform/releases') })

interface Body {
  items: ReleaseItem[]
  big: boolean
}

export const saveReleaseDraft = (body: Body) => put<ReleaseBoard>('/api/platform/releases/draft', body)
/** version 是页面上看到的号；别人刚发过、号变了就是 409 release_version_changed */
export const publishRelease = (body: Body & { version: string }) => post<Release>('/api/platform/releases', body)
export const editRelease = (id: string, body: Body) => put<Release>(`/api/platform/releases/${encodeURIComponent(id)}`, body)
