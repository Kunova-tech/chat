// 贴纸的接口，见 docs/api/openapi.yaml 的 stickers 和 ADR-0032
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, del, patch, post, put } from './client'
import type { StickerInfo } from './types'

/** 一张贴纸（和贴纸消息里的 StickerInfo 一样的字段） */
export type Sticker = StickerInfo

/** 公司贴纸包：同一家公司的人都有，贴纸编辑和管理员能改 */
export interface CompanyPack {
  id: string
  name: string
  /** false 是草稿：只有编辑和管理员拿得到 */
  published: boolean
  /** 我在自己的面板里隐藏了它 */
  hidden: boolean
  /** 全公司都能用；false 时只有选上的人、部门、团队 */
  everyone: boolean
  /** 选给了谁：只有编辑和管理员拿得到，别人是 null */
  audience: Audience | null
  /** 按编辑排的顺序；第一张就是包的图标 */
  stickers: Sticker[]
}

/** 选给的人、部门、团队 */
export interface Audience {
  userIds: string[]
  departmentIds: string[]
  teamIds: string[]
}

/** 选「谁能用」时的名单 */
export interface AudienceOptions {
  people: { id: string; displayName: string; avatarUrl: string | null; departmentId: string | null }[]
  departments: { id: string; nameZh: string | null; nameEn: string | null }[]
  teams: { id: string; name: string }[]
}

export interface MyStickers {
  /** 我的收藏，新加的在前 */
  favorites: Sticker[]
  /** 公司贴纸包，按编辑排的顺序（隐藏了的也在） */
  company: CompanyPack[]
  /** 我能管公司贴纸（贴纸编辑或管理员） */
  canEdit: boolean
}

/** 和后端一样：收藏最多 300 张，一个公司包最多 120 张 */
export const MAX_FAVORITES = 300
export const MAX_STICKERS = 120

export const stickersKey = ['stickers'] as const
export const myStickersKey = ['stickers', 'mine'] as const
export const editorsKey = ['stickers', 'editors'] as const

export function useMyStickers() {
  return useQuery({
    queryKey: myStickersKey,
    queryFn: () => api<MyStickers>('/api/stickers'),
    staleTime: 60_000,
  })
}

function form(image: Blob) {
  const body = new FormData()
  body.append('file', image, image.type === 'image/gif' ? 'sticker.gif' : 'sticker.png')
  return body
}

/** 传一张图进我的收藏（放最前面）：image 是画好的 PNG，或者原样的 GIF 动图 */
export const addFavorite = (image: Blob) => api<Sticker>('/api/stickers/favorites', { method: 'POST', body: form(image) })
/** 收藏聊天里看到的一张贴纸：复制进我的收藏；已经有同一张图时服务器直接返回那张 */
export const saveSticker = (id: string) => post<Sticker>(`/api/stickers/${id}/saved`, {})
/** 收藏或公司包里贴纸的新顺序（全部 id） */
export const reorderStickers = (packId: string, ids: string[]) => put<void>(`/api/stickers/packs/${packId}/stickers/order`, { ids })
/** 删掉收藏或公司包里选中的贴纸 */
export const deleteStickers = (packId: string, ids: string[]) => post<void>(`/api/stickers/packs/${packId}/stickers/delete`, { ids })

// ---- 公司贴纸包（编辑和管理员） ----

export const createCompanyPack = (name: string) => post<CompanyPack>('/api/stickers/packs', { name })
export const updateCompanyPack = (id: string, change: { name?: string; published?: boolean; everyone?: boolean; audience?: Audience }) =>
  patch<CompanyPack>(`/api/stickers/packs/${id}`, change)
export const deleteCompanyPack = (id: string) => del(`/api/stickers/packs/${id}`)
export const reorderCompanyPacks = (ids: string[]) => put<void>('/api/stickers/packs/order', { ids })
export const addToCompanyPack = (packId: string, image: Blob) =>
  api<Sticker>(`/api/stickers/packs/${packId}/stickers`, { method: 'POST', body: form(image) })
/** 在我的面板里隐藏或重新显示一个公司包，只影响自己 */
export const setPackHidden = (id: string, hidden: boolean) => put<void>(`/api/stickers/packs/${id}/hidden`, { hidden })

export function useAudienceOptions(enabled: boolean) {
  return useQuery({
    queryKey: ['stickers', 'audience-options'],
    queryFn: () => api<AudienceOptions>('/api/stickers/audience-options'),
    enabled,
    staleTime: 60_000,
  })
}

// ---- 贴纸编辑（管理员） ----

export function useStickerEditors() {
  return useQuery({
    queryKey: editorsKey,
    queryFn: () => api<{ userIds: string[] }>('/api/stickers/editors').then((r) => r.userIds),
  })
}

export const addStickerEditor = (userId: string) => put<void>(`/api/stickers/editors/${userId}`, {})
export const removeStickerEditor = (userId: string) => del(`/api/stickers/editors/${userId}`)

/** 贴纸有变化（自己操作完、或收到 stickers.changed）：重新拉 */
export function refreshStickers(client: QueryClient) {
  return client.invalidateQueries({ queryKey: stickersKey })
}
