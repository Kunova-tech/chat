import { create } from 'zustand'
import type { Message } from '../api/types'

/** 每个会话正在回复哪条消息（输入框上方显示引用，发出后清掉） */
export const useReplyDraft = create<{
  byConversation: Record<string, Message | undefined>
  set: (conversationId: string, message: Message | undefined) => void
}>()((set) => ({
  byConversation: {},
  set: (conversationId, message) =>
    set((state) => ({ byConversation: { ...state.byConversation, [conversationId]: message } })),
}))

/** 点了「回复」：记下要回复的消息，把光标放进输入框 */
export function startReply(message: Message) {
  useReplyDraft.getState().set(message.conversationId, message)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: message.conversationId }))
}
