import { create } from 'zustand'
import type { Message } from '../api/types'

/**
 * 每个会话正在编辑哪条消息。编辑不在消息列表里做，在底部的输入框里（像 WhatsApp、Telegram）：
 * 输入框上方一条「编辑消息」，框里是原文，保存或取消后输入框里原来没发的字回来。
 */
export const useEditDraft = create<{
  byConversation: Record<string, Message | undefined>
  set: (conversationId: string, message: Message | undefined) => void
}>()((set) => ({
  byConversation: {},
  set: (conversationId, message) =>
    set((state) => ({ byConversation: { ...state.byConversation, [conversationId]: message } })),
}))

/** 点了「编辑」：记下要编辑的消息，输入框换成编辑这条 */
export function startEdit(message: Message) {
  useEditDraft.getState().set(message.conversationId, message)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: message.conversationId }))
}

export function stopEdit(conversationId: string) {
  useEditDraft.getState().set(conversationId, undefined)
}
