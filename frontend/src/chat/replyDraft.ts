import { create } from 'zustand'
import type { Message } from '../api/types'

// 每个会话正在回复哪条消息（输入框上方显示引用，发出后清掉）。
// 和打了一半的字一样存在这台设备上（localStorage），刷新页面后还在；记着是谁的，换人登录丢掉，退出登录清掉。
// 浏览器不让用 localStorage 时只在内存里记

const KEY = 'chat:reply-drafts'

type Saved = { user: string | null; replies: Record<string, Message> }

let owner: string | null = null

function load(): Record<string, Message | undefined> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const saved = JSON.parse(raw) as Partial<Saved>
    owner = typeof saved.user === 'string' ? saved.user : null
    const replies = saved.replies && typeof saved.replies === 'object' ? saved.replies : {}
    return Object.fromEntries(
      Object.entries(replies).filter(([, m]) => m && typeof m === 'object' && typeof m.id === 'string'),
    )
  } catch {
    return {}
  }
}

function save(byConversation: Record<string, Message | undefined>) {
  try {
    const replies = Object.fromEntries(Object.entries(byConversation).filter((e): e is [string, Message] => e[1] !== undefined))
    if (Object.keys(replies).length === 0 && owner === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify({ user: owner, replies } satisfies Saved))
  } catch {
    // 存不下就只在内存里
  }
}

export const useReplyDraft = create<{
  byConversation: Record<string, Message | undefined>
  set: (conversationId: string, message: Message | undefined) => void
}>()((set, get) => ({
  byConversation: load(),
  set: (conversationId, message) => {
    set((state) => ({ byConversation: { ...state.byConversation, [conversationId]: message } }))
    save(get().byConversation)
  },
}))

/** 点了「回复」：记下要回复的消息，把光标放进输入框 */
export function startReply(message: Message) {
  useReplyDraft.getState().set(message.conversationId, message)
  window.dispatchEvent(new CustomEvent('chat:focus-composer', { detail: message.conversationId }))
}

/** 登录成功、知道是谁：不是存草稿的那个人，就把上一个人的回复草稿丢掉 */
export function keepReplyDraftsFor(userId: string) {
  if (owner !== null && owner !== userId) useReplyDraft.setState({ byConversation: {} })
  owner = userId
  save(useReplyDraft.getState().byConversation)
}

/** 退出登录：这台设备上的回复草稿全清掉 */
export function forgetReplyDrafts() {
  owner = null
  useReplyDraft.setState({ byConversation: {} })
  save({})
}
