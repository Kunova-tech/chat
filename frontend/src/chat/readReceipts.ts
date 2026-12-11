// 已读回执：别人读到哪里（GET /api/conversations/{id}/reads），和算出「已读 / 已发送」画在哪条消息下面
import type { QueryClient } from '@tanstack/react-query'
import { readsKey, type ReadEntry } from '../api/conversations'
import type { ConversationType, Message } from '../api/types'

export interface Receipt {
  messageId: string
  /** read：私聊对方读到了；sent：私聊对方还没读到；group：小群、频道、话题的「已读 n/m」 */
  kind: 'read' | 'sent' | 'group'
  /** 小群：读到这条的人和还没读到的人（点开名单用） */
  readers: string[]
  unreaders: string[]
  /** 小群：关了已读回执的人（也在 unreaders 里，名单上注明） */
  hidden: string[]
  /** 小群：m，其他在职成员数（关了回执的也算） */
  total: number
}

/** 能算「我发的」的消息：撤回的、通话记录、系统消息不算 */
const isMyPlain = (m: Message, myId: string) => m.senderId === myId && m.deletedAt === null && !m.call && !m.systemEvent

/**
 * 算出哪几条消息下面画回执。只看已经加载的消息；reads 是空的（我或对方关了回执）不画。
 * 我发的每一条都画：私聊对方读到了画「已读」，还没读到画「已发送」；小群、频道、话题每条各自的「已读 n/m」
 */
export function readReceiptsFor(messages: Message[], myId: string, reads: ReadEntry[], type: ConversationType): Receipt[] {
  // 「我的笔记」只有自己，没有谁读不读
  if (reads.length === 0 || type === 'self') return []
  const mine = messages.filter((m) => isMyPlain(m, myId))

  if (type !== 'dm') {
    // 关了回执的人算进 m，但永远算没读
    const hidden = reads.filter((r) => r.hidden).map((r) => r.userId)
    return mine.map((m) => ({
      messageId: m.id,
      kind: 'group',
      readers: reads.filter((r) => !r.hidden && r.lastReadSeq >= m.seq).map((r) => r.userId),
      unreaders: reads.filter((r) => r.hidden || r.lastReadSeq < m.seq).map((r) => r.userId),
      hidden,
      total: reads.length,
    }))
  }

  // 私聊对方关了回执：什么都不画
  const visible = reads.filter((r) => !r.hidden)
  if (visible.length === 0) return []
  const reached = Math.max(...visible.map((r) => r.lastReadSeq))
  return mine.map((m) => ({
    messageId: m.id, kind: m.seq <= reached ? 'read' : 'sent', readers: [], unreaders: [], hidden: [], total: 1,
  }))
}

/** 收到 read.receipt：把这个人读到的位置合进缓存，只取大的（晚到的旧事件不会往回退）。没拉过的会话不写，打开时会去拉 */
export function mergeRead(client: QueryClient, conversationId: string, userId: string, lastReadSeq: number) {
  client.setQueryData<ReadEntry[]>(readsKey(conversationId), (list) => {
    if (!list) return list
    const known = list.find((r) => r.userId === userId)
    if (!known) return [...list, { userId, lastReadSeq }]
    // 原来关着回执的人又打开了：换成他真的读到的位置
    if (!known.hidden && known.lastReadSeq >= lastReadSeq) return list
    return list.map((r) => (r.userId === userId ? { userId, lastReadSeq: Math.max(r.hidden ? 0 : r.lastReadSeq, lastReadSeq) } : r))
  })
}
