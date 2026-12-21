import { create } from 'zustand'
import { haptic } from '../native/haptic'

/**
 * 手机上的多选（像 Telegram）：长按消息旁边的空白处，或者长按菜单里点「多选」，进入多选；
 * 之后点一条选上 / 取消，底部一条「已选 n 条 · 转发」。一次只在一个会话里选，换会话、全取消就退出。
 * ids 按点的先后记，转发时再按消息的先后排
 */
interface Selection {
  conversationId: string | null
  ids: string[]
  start: (conversationId: string, id: string) => void
  toggle: (conversationId: string, id: string) => void
  clear: () => void
}

/** 一次最多选几条（转发是一条条发的，太多了要等很久） */
export const MAX_SELECTED = 50

export const useMessageSelection = create<Selection>((set) => ({
  conversationId: null,
  ids: [],
  start: (conversationId, id) => set({ conversationId, ids: [id] }),
  toggle: (conversationId, id) =>
    set((s) => {
      if (s.conversationId !== conversationId) return { conversationId, ids: [id] }
      if (s.ids.includes(id)) {
        const ids = s.ids.filter((x) => x !== id)
        // 一条都没选了就退出多选
        return ids.length === 0 ? { conversationId: null, ids } : { ids }
      }
      return s.ids.length >= MAX_SELECTED ? s : { ids: [...s.ids, id] }
    }),
  clear: () => set({ conversationId: null, ids: [] }),
}))


/** 进入多选、选上这一条；输入框的键盘先收起来，底部换成多选的操作条 */
export function startSelecting(m: { conversationId: string; id: string }) {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  haptic('press')
  useMessageSelection.getState().start(m.conversationId, m.id)
}
