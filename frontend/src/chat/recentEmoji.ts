import { create } from 'zustand'
import { REACTION_EMOJI } from '../api/types'

// 表情面板里「最近用过」的表情：只记在这台设备上（localStorage），最多 24 个，最新的在前。
// 第一次用时先放原来那 10 个常用的。私密窗口、禁用存储时读写会出错，这时只在内存里记。
const KEY = 'chat:recent-emoji'
const MAX = 24

function load(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return [...REACTION_EMOJI]
    const list: unknown = JSON.parse(raw)
    return Array.isArray(list) ? list.filter((e): e is string => typeof e === 'string' && e.length <= 16) : [...REACTION_EMOJI]
  } catch {
    return [...REACTION_EMOJI]
  }
}

export const useRecentEmoji = create<{ list: string[]; use: (emoji: string) => void }>()((set, get) => ({
  list: load(),
  use: (emoji) => {
    const list = [emoji, ...get().list.filter((e) => e !== emoji)].slice(0, MAX)
    set({ list })
    try {
      localStorage.setItem(KEY, JSON.stringify(list))
    } catch {
      // 存不下就只在内存里
    }
  },
}))
