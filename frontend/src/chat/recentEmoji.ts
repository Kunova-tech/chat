import { create } from 'zustand'
import { REACTION_EMOJI } from '../api/types'

// 表情面板里「最近用过」的表情：只记在这台设备上（localStorage），最多 24 个，最新的在前。
// 第一次用时先放原来那 10 个常用的。私密窗口、禁用存储时读写会出错，这时只在内存里记。
const KEY = 'chat:recent-emoji'
const MAX = 24

/** 本机存着的；没存过、读不了、存坏了是 null */
function saved(): string[] | null {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return Array.isArray(list) ? list.filter((e): e is string => typeof e === 'string' && e.length <= 16) : null
  } catch {
    return null
  }
}

/** 存不下（私密窗口、存满了）时只在内存里记，不再从本机读：那里是旧的，读了会把刚用过的冲掉 */
let stored = true

export const useRecentEmoji = create<{ list: string[]; use: (emoji: string) => void }>()((set, get) => ({
  list: saved() ?? [...REACTION_EMOJI],
  use: (emoji) => {
    // 先读最新的再放：别的窗口、标签页刚记的不冲掉
    const list = [emoji, ...((stored ? saved() : null) ?? get().list).filter((e) => e !== emoji)].slice(0, MAX)
    set({ list })
    try {
      localStorage.setItem(KEY, JSON.stringify(list))
      stored = true
    } catch {
      stored = false
    }
  },
}))

if (typeof window !== 'undefined') {
  // 别的窗口、标签页里用了：下次打开面板也排在前面
  window.addEventListener('storage', (e) => {
    const list = e.key === KEY ? saved() : null
    if (list) useRecentEmoji.setState({ list })
  })
}
