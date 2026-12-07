// 已读回执：别人读到哪里（GET /api/conversations/{id}/reads），和算出「已读 / 已发送」画在哪条消息下面
import type { QueryClient } from '@tanstack/react-query'
import type { ConversationType, Message } from '../api/types'

/** 一个别人读到哪：只有在职、开着已读回执的其他成员 */
export interface ReadEntry {
  userId: string
  lastReadSeq: number
}

export const readsKey = (conversationId: string) => ['reads', conversationId] as const

export interface Receipt {
  messageId: string
  /** read：私聊对方读到了；sent：私聊对方还没读到；group：小群的「已读 n/m」 */
  kind: 'read' | 'sent' | 'group'
  /** 小群：读到这条的人和还没读到的人（点开名单用） */
  readers: string[]
  unreaders: string[]
  /** 小群：m，开着回执的其他在职成员数 */
  total: number
}

/** 能算「我发的」的消息：撤回的、通话记录、系统消息不算 */
const isMyPlain = (m: Message, myId: string) => m.senderId === myId && m.deletedAt === null && !m.call && !m.systemEvent

/**
 * 算出哪几条消息下面画回执。只看已经加载的消息；频道不画；reads 是空的（我或对方关了回执）也不画。
 * 私聊最多两条：对方读到的我最新那条画「已读」，我更新的那条画「已发送」。小群只画我最新一条的「已读 n/m」
 */
export function readReceiptsFor(messages: Message[], myId: string, reads: ReadEntry[], type: ConversationType): Receipt[] {
  if (type === 'channel' || reads.length === 0) return []
  const mine = messages.filter((m) => isMyPlain(m, myId))
  const newest = mine.at(-1)
  if (!newest) return []

  if (type === 'group') {
    const readers = reads.filter((r) => r.lastReadSeq >= newest.seq).map((r) => r.userId)
    const unreaders = reads.filter((r) => r.lastReadSeq < newest.seq).map((r) => r.userId)
    return [{ messageId: newest.id, kind: 'group', readers, unreaders, total: reads.length }]
  }

  const reached = Math.max(...reads.map((r) => r.lastReadSeq))
  const readMessage = mine.findLast((m) => m.seq <= reached)
  const out: Receipt[] = []
  if (readMessage) out.push({ messageId: readMessage.id, kind: 'read', readers: [], unreaders: [], total: 1 })
  if (newest.seq > reached) out.push({ messageId: newest.id, kind: 'sent', readers: [], unreaders: [], total: 1 })
  return out
}

/** 收到 read.receipt：把这个人读到的位置合进缓存，只取大的（晚到的旧事件不会往回退）。没拉过的会话不写，打开时会去拉 */
export function mergeRead(client: QueryClient, conversationId: string, userId: string, lastReadSeq: number) {
  client.setQueryData<ReadEntry[]>(readsKey(conversationId), (list) => {
    if (!list) return list
    const known = list.find((r) => r.userId === userId)
    if (!known) return [...list, { userId, lastReadSeq }]
    if (known.lastReadSeq >= lastReadSeq) return list
    return list.map((r) => (r.userId === userId ? { ...r, lastReadSeq } : r))
  })
}
