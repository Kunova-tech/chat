import { create } from 'zustand'
import type { Message } from '../api/types'

/**
 * 每个会话正在编辑哪条消息。编辑不在消息列表里做，在底部的输入框里（像 WhatsApp、Telegram）：
 * 输入框上方一条「编辑消息」，框里是原文，保存或取消后输入框里原来没发的字回来。
 *
 * 和别的草稿一样存在这台设备上（localStorage）：刷新页面后还在编辑那条，框里改了一半的字也在；
 * 记着是谁的，换人登录丢掉，退出登录清掉。浏览器不让用 localStorage 时只在内存里记
 */

const KEY = 'chat:edit-drafts'

type Saved = { user: string | null; edits: Record<string, { message: Message; text?: string }> }

let owner: string | null = null

interface State {
  byConversation: Record<string, Message | undefined>
  /** 框里改到一半的字（还没改过就没有，框里是原文） */
  texts: Record<string, string | undefined>
  set: (conversationId: string, message: Message | undefined) => void
  setText: (conversationId: string, text: string) => void
}

function load(): Pick<State, 'byConversation' | 'texts'> {
  const empty = { byConversation: {}, texts: {} }
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return empty
    const saved = JSON.parse(raw) as Partial<Saved>
    owner = typeof saved.user === 'string' ? saved.user : null
    const byConversation: Record<string, Message> = {}
    const texts: Record<string, string> = {}
    for (const [id, e] of Object.entries(saved.edits ?? {})) {
      if (!e || typeof e.message?.id !== 'string') continue
      byConversation[id] = e.message
      if (typeof e.text === 'string') texts[id] = e.text
    }
    return { byConversation, texts }
  } catch {
    return empty
  }
}

function save({ byConversation, texts }: Pick<State, 'byConversation' | 'texts'>) {
  try {
    const edits: Saved['edits'] = {}
    for (const [id, message] of Object.entries(byConversation)) {
      if (message) edits[id] = { message, text: texts[id] }
    }
    if (Object.keys(edits).length === 0 && owner === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ user: owner, edits } satisfies Saved))
  } catch {
    // 存不下就只在内存里
  }
}

export const useEditDraft = create<State>()((set, get) => ({
  ...load(),
  // 换了一条编辑（或结束编辑）：改到一半的字作废
  set: (conversationId, message) => {
    set((state) => ({
      byConversation: { ...state.byConversation, [conversationId]: message },
      texts: { ...state.texts, [conversationId]: undefined },
    }))
    save(get())
  },
  setText: (conversationId, text) => {
    if (!get().byConversation[conversationId]) return
    set((state) => ({ texts: { ...state.texts, [conversationId]: text } }))
    save(get())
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
  if (owner !== null && owner !== userId) useEditDraft.setState({ byConversation: {}, texts: {} })
  owner = userId
  save(useEditDraft.getState())
}

/** 退出登录：这台设备上的编辑草稿全清掉 */
export function forgetEditDrafts() {
  owner = null
  useEditDraft.setState({ byConversation: {}, texts: {} })
  save({ byConversation: {}, texts: {} })
}
