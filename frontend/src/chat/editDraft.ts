import { create } from 'zustand'
import type { Message } from '../api/types'
import { draftStorage } from './draftStorage'

/**
 * 每个会话正在编辑哪条消息。编辑不在消息列表里做，在底部的输入框里（像 WhatsApp、Telegram）：
 * 输入框上方一条「编辑消息」，框里是原文，保存或取消后输入框里原来没发的字回来。
 *
 * 和别的草稿一样存在这台设备上（draftStorage）：刷新页面后还在编辑那条，框里改了一半的字也在。
 * 别的标签页开始编辑，这一页开着的输入框不跟着变
 */

interface Edit {
  message: Message
  text?: string
}

const storage = draftStorage<Edit>('chat:edit-drafts', 'edits', (v) => {
  const e = v as Partial<Edit> | null
  if (!e || typeof e.message?.id !== 'string') return undefined
  return { message: e.message, ...(typeof e.text === 'string' ? { text: e.text } : {}) }
})

interface State {
  byConversation: Record<string, Message | undefined>
  /** 框里改到一半的字（还没改过就没有，框里是原文） */
  texts: Record<string, string | undefined>
  set: (conversationId: string, message: Message | undefined) => void
  setText: (conversationId: string, text: string) => void
}

type Kept = Pick<State, 'byConversation' | 'texts'>

const fromEdits = (edits: Record<string, Edit>): Kept => ({
  byConversation: Object.fromEntries(Object.entries(edits).map(([id, e]) => [id, e.message])),
  texts: Object.fromEntries(Object.entries(edits).map(([id, e]) => [id, e.text])),
})

function toEdits({ byConversation, texts }: Kept) {
  const edits: Record<string, Edit> = {}
  for (const [id, message] of Object.entries(byConversation)) if (message) edits[id] = { message, text: texts[id] }
  return edits
}

export const useEditDraft = create<State>()((set, get) => ({
  ...fromEdits(storage.load()),
  // 换了一条编辑（或结束编辑）：改到一半的字作废
  set: (conversationId, message) => {
    set((state) => ({
      byConversation: { ...state.byConversation, [conversationId]: message },
      texts: { ...state.texts, [conversationId]: undefined },
    }))
    storage.put(conversationId, message && { message })
  },
  setText: (conversationId, text) => {
    const message = get().byConversation[conversationId]
    if (!message) return
    set((state) => ({ texts: { ...state.texts, [conversationId]: text } }))
    storage.put(conversationId, { message, text })
  },
}))

/** 点了「编辑」：记下要编辑的消息，输入框换成编辑这条 */
export function startEdit(message: Message) {
  useEditDraft.getState().set(message.conversationId, message)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: message.conversationId }))
}

export function stopEdit(conversationId: string) {
  useEditDraft.getState().set(conversationId, undefined)
}

/** 登录成功、知道是谁：不是存草稿的那个人，就把上一个人的编辑丢掉 */
export function keepEditDraftsFor(userId: string) {
  useEditDraft.setState((state) => fromEdits(storage.keepFor(userId, toEdits(state))))
}

/** 退出登录：这台设备上的编辑草稿全清掉 */
export function forgetEditDrafts() {
  storage.forget()
  useEditDraft.setState({ byConversation: {}, texts: {} })
}
