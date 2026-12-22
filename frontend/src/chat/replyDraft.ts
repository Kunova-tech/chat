import { create } from 'zustand'
import type { Message } from '../api/types'
import { draftStorage } from './draftStorage'

// 每个会话正在回复哪条消息（输入框上方显示引用，发出后清掉）。
// 和打了一半的字一样存在这台设备上（draftStorage），刷新页面后还在。
// 别的标签页点了「回复」，这一页开着的输入框不跟着变（不然正打着字会突然变成回复）

const storage = draftStorage('chat:reply-drafts', 'replies', (v) =>
  v && typeof v === 'object' && typeof (v as Message).id === 'string' ? (v as Message) : undefined,
)

export const useReplyDraft = create<{
  byConversation: Record<string, Message | undefined>
  set: (conversationId: string, message: Message | undefined) => void
}>()((set) => ({
  byConversation: storage.load(),
  set: (conversationId, message) => {
    set((state) => ({ byConversation: { ...state.byConversation, [conversationId]: message } }))
    storage.put(conversationId, message)
  },
}))

/** 点了「回复」：记下要回复的消息，把光标放进输入框 */
export function startReply(message: Message) {
  useReplyDraft.getState().set(message.conversationId, message)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: message.conversationId }))
}

/** 登录成功、知道是谁：不是存草稿的那个人，就把上一个人的回复草稿丢掉 */
export function keepReplyDraftsFor(userId: string) {
  useReplyDraft.setState((state) => ({ byConversation: storage.keepFor(userId, present(state.byConversation)) }))
}

const present = (all: Record<string, Message | undefined>) =>
  Object.fromEntries(Object.entries(all).filter((e): e is [string, Message] => e[1] !== undefined))

/** 退出登录：这台设备上的回复草稿全清掉 */
export function forgetReplyDrafts() {
  storage.forget()
  useReplyDraft.setState({ byConversation: {} })
}
