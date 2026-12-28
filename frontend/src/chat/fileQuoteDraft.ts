import { create } from 'zustand'
import type { FileQuote } from '../api/types'
import { draftStorage } from './draftStorage'

// 每个会话的输入框要带上的文件引用（「引用这一页」「引用 B2」），输入框上方显示，发出后清掉。
// 和回复草稿（replyDraft）一样存在这台设备上，刷新页面后还在

const storage = draftStorage('chat:file-quote-drafts', 'quotes', (v) =>
  v && typeof v === 'object' && typeof (v as FileQuote).attachment?.id === 'string' ? (v as FileQuote) : undefined,
)

export const useFileQuoteDraft = create<{
  byConversation: Record<string, FileQuote | undefined>
  set: (conversationId: string, quote: FileQuote | undefined) => void
}>()((set) => ({
  byConversation: storage.load(),
  set: (conversationId, quote) => {
    set((state) => ({ byConversation: { ...state.byConversation, [conversationId]: quote } }))
    storage.put(conversationId, quote)
  },
}))

/** 点了「引用」：放到输入框上方，光标放进输入框，不自动发 */
export function startFileQuote(conversationId: string, quote: FileQuote) {
  useFileQuoteDraft.getState().set(conversationId, quote)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: conversationId }))
}

const present = (all: Record<string, FileQuote | undefined>) =>
  Object.fromEntries(Object.entries(all).filter((e): e is [string, FileQuote] => e[1] !== undefined))

/** 登录成功、知道是谁：不是存草稿的那个人，就丢掉 */
export function keepFileQuotesFor(userId: string) {
  useFileQuoteDraft.setState((state) => ({ byConversation: storage.keepFor(userId, present(state.byConversation)) }))
}

/** 退出登录：全清掉 */
export function forgetFileQuotes() {
  storage.forget()
  useFileQuoteDraft.setState({ byConversation: {} })
}
