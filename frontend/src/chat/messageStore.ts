import { create } from 'zustand'
import type { Attachment, FileQuote, Message, StickerInfo, WorkCard } from '../api/types'

/** 自己刚发、服务器还没确认的消息 */
export interface PendingMessage {
  clientMsgId: string
  conversationId: string
  body: string
  /** 回复哪条消息 */
  replyToId: string | null
  mentionIds: string[]
  mentionsAll: boolean
  attachments: Attachment[]
  /** 发贴纸时才有（body 是空的） */
  sticker?: StickerInfo | null
  /** 输入框里点了链接卡片的 ×：这条不带卡片 */
  noLinkPreview?: boolean
  /** 引用的文件位置 */
  fileQuote?: FileQuote
  /** 「问 Head」带着的工作 */
  workCard?: WorkCard
  /** 勾了「原图」：附件的原片一直留着 */
  keepOriginals?: boolean
  createdAt: string
  /** sending：在发或者等网络恢复后自动重发；failed：服务器拒绝了，要用户处理 */
  status: 'sending' | 'failed'
  errorCode?: string
}

export interface ConversationMessages {
  /** 知道的所有消息，按 seq 升序，没有重复 */
  messages: Message[]
  /** 第一页拉下来了。没拉之前的推送不存，打开时会拉最新的 */
  loaded: boolean
  /** 比最早那条更早的还有没有 */
  hasOlder: boolean
  /** 已同步到第几号（docs/events.md）。比它新的变化要么推送来，要么补拉 */
  syncSeq: number
  /** 自己清空聊天记录到的位置（只对自己删除）：号不超过它的消息不留，之后推来、补拉来的也不收 */
  clearedSeq: number
  /** 自己只对自己删掉的消息 id：之后别人点表情、编辑推来的新版本也不收 */
  hidden: string[]
}

interface State {
  /** 拉下来的消息整个清掉一次（退出登录、换人登录）就加一：之前发出去的请求回来时对不上，结果不要（sync） */
  epoch: number
  byConversation: Record<string, ConversationMessages>
  pending: Record<string, PendingMessage[]>
  merge: (conversationId: string, messages: Message[], extra?: Partial<Omit<ConversationMessages, 'messages'>>) => void
  /** 同步位置只往前走 */
  advance: (conversationId: string, syncSeq: number) => void
  confirm: (conversationId: string, clientMsgIds: string[]) => void
  addPending: (message: PendingMessage) => void
  updatePending: (conversationId: string, clientMsgId: string, change: Partial<PendingMessage>) => void
  removePending: (conversationId: string, clientMsgId: string) => void
  /** 只对自己删掉这几条（本机删的，或别的设备删了推来的、补拉带回来的） */
  hide: (conversationId: string, messageIds: string[]) => void
  /** 清空到 seq：号不超过它的都拿掉（只往前走） */
  clearUpTo: (conversationId: string, seq: number) => void
  /** 只留最新的 count 条，更早的放掉（以后往上翻时重新拉） */
  keepLatest: (conversationId: string, count: number) => void
  forget: (conversationId: string) => void
  /** 拿掉所有没发出去的（退出登录、换了人登录：outbox） */
  dropAllPending: () => void
  /** 断开连接（退出登录、登录过期）时清掉拉下来的消息；没发出去的留着，同一个人回来接着发（outbox 管什么时候丢） */
  resetMessages: () => void
  reset: () => void
}

const EMPTY: ConversationMessages = { messages: [], loaded: false, hasOlder: true, syncSeq: 0, clearedSeq: 0, hidden: [] }

/** 自己看得到的：没被清空、没被自己删掉 */
function visible(entry: Pick<ConversationMessages, 'clearedSeq' | 'hidden'>, messages: Message[]) {
  if (entry.clearedSeq === 0 && entry.hidden.length === 0) return messages
  const hidden = new Set(entry.hidden)
  return messages.filter((m) => m.seq > entry.clearedSeq && !hidden.has(m.id))
}

function withoutConfirmed(state: State, conversationId: string, ids: Iterable<string>) {
  const list = state.pending[conversationId]
  if (!list) return state.pending
  const confirmed = new Set(ids)
  const rest = list.filter((p) => !confirmed.has(p.clientMsgId))
  return rest.length === list.length ? state.pending : { ...state.pending, [conversationId]: rest }
}

/**
 * 每个会话的消息。消息来自三个地方：第一页 / 翻历史、推送、断线后补拉，
 * 都经过 merge：按 id 去重，同一条消息只用更新的版本（updatedSeq 更大），按 seq 排序。
 * 所以不管到达顺序如何，显示的结果都一样。
 */
export const useMessageStore = create<State>()((set) => ({
  epoch: 0,
  byConversation: {},
  pending: {},
  merge: (conversationId, incoming, extra) =>
    set((state) => {
      const current = state.byConversation[conversationId] ?? EMPTY
      const byId = new Map(current.messages.map((m) => [m.id, m]))
      for (const m of incoming) {
        const existing = byId.get(m.id)
        if (!existing || m.updatedSeq >= existing.updatedSeq) byId.set(m.id, m)
      }
      const next: ConversationMessages = { ...current, ...extra, messages: [] }
      if (extra?.syncSeq !== undefined) next.syncSeq = Math.max(current.syncSeq, extra.syncSeq)
      if (extra?.clearedSeq !== undefined) next.clearedSeq = Math.max(current.clearedSeq, extra.clearedSeq)
      if (extra?.hidden !== undefined) next.hidden = [...new Set([...current.hidden, ...extra.hidden])]
      next.messages = visible(next, [...byId.values()].sort((a, b) => a.seq - b.seq))
      return {
        byConversation: { ...state.byConversation, [conversationId]: next },
        pending: withoutConfirmed(state, conversationId, incoming.map((m) => m.clientMsgId)),
      }
    }),
  advance: (conversationId, syncSeq) =>
    set((state) => {
      const current = state.byConversation[conversationId]
      if (!current || syncSeq <= current.syncSeq) return state
      return { byConversation: { ...state.byConversation, [conversationId]: { ...current, syncSeq } } }
    }),
  confirm: (conversationId, clientMsgIds) =>
    set((state) => ({ pending: withoutConfirmed(state, conversationId, clientMsgIds) })),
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
  hide: (conversationId, messageIds) =>
    set((state) => {
      const current = state.byConversation[conversationId] ?? EMPTY
      const fresh = messageIds.filter((id) => !current.hidden.includes(id))
      if (fresh.length === 0) return state
      const next = { ...current, hidden: [...current.hidden, ...fresh] }
      next.messages = visible(next, current.messages)
      return { byConversation: { ...state.byConversation, [conversationId]: next } }
    }),
  clearUpTo: (conversationId, seq) =>
    set((state) => {
      const current = state.byConversation[conversationId] ?? EMPTY
      if (seq <= current.clearedSeq) return state
      const next = { ...current, clearedSeq: seq }
      next.messages = visible(next, current.messages)
      // 清空的是从头到这里的全部：已经拉下来的里面有被清掉的（或者都清了），更早的也都清了，上面不用再翻
      if (next.messages.length === 0 || (current.messages[0]?.seq ?? Infinity) <= seq) next.hasOlder = false
      return { byConversation: { ...state.byConversation, [conversationId]: next } }
    }),
  keepLatest: (conversationId, count) =>
    set((state) => {
      const current = state.byConversation[conversationId]
      if (!current || current.messages.length <= count) return state
      const next = { ...current, messages: current.messages.slice(-count), hasOlder: true }
      return { byConversation: { ...state.byConversation, [conversationId]: next } }
    }),
  forget: (conversationId) =>
    set((state) => {
      const { [conversationId]: _, ...rest } = state.byConversation
      return { byConversation: rest }
    }),
  dropAllPending: () => set({ pending: {} }),
  resetMessages: () => set((state) => ({ byConversation: {}, epoch: state.epoch + 1 })),
  reset: () => set((state) => ({ byConversation: {}, pending: {}, epoch: state.epoch + 1 })),
}))

export type SyncStep = 'advance' | 'applied' | 'gap'

/**
 * 收到一个带号的事件时怎么办：正好是下一号就往前走；号不比已同步的大，说明已经有了（同一号的
 * 第二个事件，或者补拉先拿到了）；号更大说明中间漏了，要补拉。
 */
export function syncStep(syncSeq: number, eventSeq: number): SyncStep {
  if (eventSeq === syncSeq + 1) return 'advance'
  if (eventSeq <= syncSeq) return 'applied'
  return 'gap'
}
