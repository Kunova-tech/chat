import { create } from 'zustand'
import type { StickerInfo } from '../api/types'

// 最近用过的贴纸：只记在这台设备上（localStorage），最多 24 张，最新的在前。
// 私密窗口、禁用存储时读写会出错，这时只在内存里记。
const KEY = 'chat:recent-stickers'
const MAX = 24

function load(): StickerInfo[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((s): s is StickerInfo => typeof s?.id === 'string' && typeof s?.url === 'string') : []
  } catch {
    return []
  }
}

export const useRecentStickers = create<{
  list: StickerInfo[]
  use: (sticker: StickerInfo) => void
  forget: (ids: string[]) => void
}>()((set, get) => {
  const save = (list: StickerInfo[]) => {
    set({ list })
    try {
      localStorage.setItem(KEY, JSON.stringify(list))
    } catch {
      // 存不下就只在内存里
    }
  }
  return {
    list: load(),
    use: (sticker) => save([sticker, ...get().list.filter((s) => s.id !== sticker.id)].slice(0, MAX)),
    forget: (ids) => save(get().list.filter((s) => !ids.includes(s.id))),
  }
})
