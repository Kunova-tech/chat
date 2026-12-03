import { create } from 'zustand'
import type { Message } from '../api/types'

/** 自己刚发、服务器还没确认的消息 */
export interface PendingMessage {
  clientMsgId: string
  conversationId: string
  body: string
  createdAt: string
  /** sending：在发或者等网络恢复后自动重发；failed：服务器拒绝了，要用户处理 */
  status: 'sending' | 'failed'
  errorCode?: string
}

export interface ConversationMessages {
  /** 按 seq 升序，没有重复 */
  messages: Message[]
  /** 第一页拉下来了。没拉之前推送来的消息也先存着 */
  loaded: boolean
  /** 比最早那条更早的还有没有 */
  hasOlder: boolean
}

interface State {
  byConversation: Record<string, ConversationMessages>
  pending: Record<string, PendingMessage[]>
  merge: (conversationId: string, messages: Message[], extra?: Partial<Omit<ConversationMessages, 'messages'>>) => void
  addPending: (message: PendingMessage) => void
  updatePending: (conversationId: string, clientMsgId: string, change: Partial<PendingMessage>) => void
  removePending: (conversationId: string, clientMsgId: string) => void
  forget: (conversationId: string) => void
  reset: () => void
}

const EMPTY: ConversationMessages = { messages: [], loaded: false, hasOlder: true }

/**
 * 每个会话的消息。消息来自三个地方：第一页 / 翻历史、推送、断线后补拉，
 * 都经过 merge：按 seq 去重、排序，所以不管到达顺序如何，显示的顺序都一样。
 */
export const useMessageStore = create<State>()((set) => ({
  byConversation: {},
  pending: {},
  merge: (conversationId, incoming, extra) =>
    set((state) => {
      const current = state.byConversation[conversationId] ?? EMPTY
      const bySeq = new Map(current.messages.map((m) => [m.seq, m]))
      for (const m of incoming) bySeq.set(m.seq, m)
      const messages = [...bySeq.values()].sort((a, b) => a.seq - b.seq)
      const confirmed = new Set(incoming.map((m) => m.clientMsgId))
      const pending = state.pending[conversationId]?.filter((p) => !confirmed.has(p.clientMsgId))
      return {
        byConversation: { ...state.byConversation, [conversationId]: { ...current, ...extra, messages } },
        pending: pending ? { ...state.pending, [conversationId]: pending } : state.pending,
      }
    }),
  addPending: (message) =>
    set((state) => ({
      pending: {
        ...state.pending,
        [message.conversationId]: [...(state.pending[message.conversationId] ?? []), message],
      },
    })),
  updatePending: (conversationId, clientMsgId, change) =>
    set((state) => ({
      pending: {
        ...state.pending,
        [conversationId]: (state.pending[conversationId] ?? []).map((p) =>
          p.clientMsgId === clientMsgId ? { ...p, ...change } : p,
        ),
      },
    })),
  removePending: (conversationId, clientMsgId) =>
    set((state) => ({
      pending: {
        ...state.pending,
        [conversationId]: (state.pending[conversationId] ?? []).filter((p) => p.clientMsgId !== clientMsgId),
      },
    })),
  forget: (conversationId) =>
    set((state) => {
      const { [conversationId]: _, ...rest } = state.byConversation
      return { byConversation: rest }
    }),
  reset: () => set({ byConversation: {}, pending: {} }),
}))

/**
 * 从哪一条之后开始缺消息：第一页最早那条往后，seq 应该是连续的。
 * 返回缺口前最后一条的 seq；没有缺口返回 null。
 */
export function firstGap(messages: Message[]): number | null {
  for (let i = 1; i < messages.length; i++) {
    if (messages[i].seq !== messages[i - 1].seq + 1) return messages[i - 1].seq
  }
  return null
}
