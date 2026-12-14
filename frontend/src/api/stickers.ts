// 自创贴纸的接口，见 docs/api/openapi.yaml 的 stickers
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { api, del, patch, post, put } from './client'
import type { StickerInfo } from './types'

/** 包里的一张贴纸（和贴纸消息里的 StickerInfo 一样的字段） */
export type Sticker = StickerInfo

export interface StickerPack {
  id: string
  name: string
  ownerId: string
  /** 是我建的：只有我能改名、加删贴纸、删包 */
  mine: boolean
  /** 在我的贴纸面板里 */
  added: boolean
  /** 按顺序；第一张就是包的图标 */
  stickers: Sticker[]
}

/** 和后端一样：一个包最多 120 张，上传最大 5 MB（做好的 PNG 远小于这个） */
export const MAX_STICKERS = 120

export const stickersKey = ['stickers'] as const
export const myPacksKey = ['stickers', 'mine'] as const
export const packKey = (id: string) => ['stickers', 'pack', id] as const

/** 我贴纸面板里的包，按我排的顺序 */
export function useMyPacks() {
  return useQuery({
    queryKey: myPacksKey,
    queryFn: () => api<{ packs: StickerPack[] }>('/api/stickers/packs').then((r) => r.packs),
    staleTime: 60_000,
  })
}

/** 任何一个包（看别人发的贴纸是哪个包的） */
export function usePack(id: string | null) {
  return useQuery({
    queryKey: packKey(id ?? ''),
    queryFn: () => api<StickerPack>(`/api/stickers/packs/${id}`),
    enabled: id !== null,
    retry: false,
  })
}

export const createPack = (name: string) => post<StickerPack>('/api/stickers/packs', { name })
export const renamePack = (id: string, name: string) => patch<StickerPack>(`/api/stickers/packs/${id}`, { name })
export const deletePack = (id: string) => del(`/api/stickers/packs/${id}`)
export const addPack = (id: string) => put<StickerPack>(`/api/stickers/packs/${id}/added`, {})
export const removePack = (id: string) => del(`/api/stickers/packs/${id}/added`)
export const reorderMyPacks = (ids: string[]) => put<void>('/api/stickers/packs/order', { ids })
export const reorderStickers = (packId: string, ids: string[]) =>
  put<StickerPack>(`/api/stickers/packs/${packId}/stickers/order`, { ids })
export const setStickerEmoji = (id: string, emoji: string | null) => patch<Sticker>(`/api/stickers/${id}`, { emoji })
export const deleteSticker = (id: string) => del(`/api/stickers/${id}`)

/** 往包里加一张做好的贴纸（PNG） */
/** image 是画好的 PNG，或者原样的 GIF 动图 */
export function uploadSticker(packId: string, image: Blob, emoji: string | null) {
  const form = new FormData()
  form.append('file', image, image.type === 'image/gif' ? 'sticker.gif' : 'sticker.png')
  if (emoji) form.append('emoji', emoji)
  return api<Sticker>(`/api/stickers/packs/${packId}/stickers`, { method: 'POST', body: form })
}

/** 贴纸有变化（自己操作完、或收到 stickers.changed）：面板和看过的包都重新拉 */
export function refreshStickers(client: QueryClient) {
  return client.invalidateQueries({ queryKey: stickersKey })
}
