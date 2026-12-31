import { create } from 'zustand'
import type { WorkCard } from '../api/types'
import { draftStorage } from '../chat/draftStorage'

// 「问 Head」：要跟着下一条消息一起发的工作卡片，显示在输入框上方，发出后清掉（ADR-0044）。
// 和文件引用（chat/fileQuoteDraft）一样存在这台设备上，刷新页面后还在

const storage = draftStorage('chat:work-card-drafts', 'cards', (v) =>
  v && typeof v === 'object' && typeof (v as WorkCard).itemId === 'string' && typeof (v as WorkCard).title === 'string' ? (v as WorkCard) : undefined,
)

export const useWorkCardDraft = create<{
  byConversation: Record<string, WorkCard | undefined>
  set: (conversationId: string, card: WorkCard | undefined) => void
}>()((set) => ({
  byConversation: storage.load(),
  set: (conversationId, card) => {
    set((state) => ({ byConversation: { ...state.byConversation, [conversationId]: card } }))
    storage.put(conversationId, card)
  },
}))

/** 放到那个私聊的输入框上方，不自动发：问题要自己写 */
export const startWorkCard = (conversationId: string, card: WorkCard) => useWorkCardDraft.getState().set(conversationId, card)

const present = (all: Record<string, WorkCard | undefined>) =>
  Object.fromEntries(Object.entries(all).filter((e): e is [string, WorkCard] => e[1] !== undefined))

/** 登录成功、知道是谁：不是存草稿的那个人，就丢掉 */
export function keepWorkCardsFor(userId: string) {
  useWorkCardDraft.setState((state) => ({ byConversation: storage.keepFor(userId, present(state.byConversation)) }))
}

/** 退出登录：全清掉 */
export function forgetWorkCards() {
  storage.forget()
  useWorkCardDraft.setState({ byConversation: {} })
}
