// 已读回执：按别人读到哪里（api/conversations.ts 的 useReads）算出「已读 / 已发送」画在哪条消息下面
import type { ReadEntry } from '../api/conversations'
import type { ConversationType, Message } from '../api/types'

export interface Receipt {
  messageId: string
  /** read：私聊对方读到了；sent：私聊对方还没读到；group：小群、频道、话题的「已读 n/m」 */
  kind: 'read' | 'sent' | 'group'
  /** 小群：读到这条的人和还没读到的人（点开名单用） */
  readers: string[]
  unreaders: string[]
  /** 小群：m，其他在职成员数 */
  total: number
}

/** 这一条谁读了、谁没读（「已读 n/m」和名单）：读到的位置到了这条的号就算读了 */
export function readByFor(m: Message, reads: ReadEntry[]): Receipt {
  return {
    messageId: m.id,
    kind: 'group',
    readers: reads.filter((r) => r.lastReadSeq >= m.seq).map((r) => r.userId),
    unreaders: reads.filter((r) => r.lastReadSeq < m.seq).map((r) => r.userId),
    total: reads.length,
  }
}

/** 能算「我发的」的消息：撤回的、通话记录、系统消息不算 */
const isMyPlain = (m: Message, myId: string) => m.senderId === myId && m.deletedAt === null && !m.call && !m.systemEvent

/**
 * 算出哪几条消息下面画回执。只看已经加载的消息；reads 是空的（还没拉到、只剩我一个、我自己显示为离线）不画。
 * 不再每条都画（一长串「已读」太占地方），像 iMessage 那样只标最新的：
 * 私聊在对方读到的我最后一条下面画「已读」，后面还有没读到的，只在我最新一条下面画「已发送」；
 * 小群、频道、话题只在我最新一条下面画「已读 n/m」
 */
export function readReceiptsFor(messages: Message[], myId: string, reads: ReadEntry[], type: ConversationType): Receipt[] {
  // 「我的笔记」只有自己，没有谁读不读
  if (reads.length === 0 || type === 'self') return []
  const mine = messages.filter((m) => isMyPlain(m, myId))

  if (type !== 'dm') return mine.slice(-1).map((m) => readByFor(m, reads))

  const reached = Math.max(...reads.map((r) => r.lastReadSeq))
  const lastRead = mine.filter((m) => m.seq <= reached).at(-1)
  const last = mine.at(-1)
  const out: Receipt[] = []
  if (lastRead) out.push({ messageId: lastRead.id, kind: 'read', readers: [], unreaders: [], total: 1 })
  if (last && last !== lastRead) out.push({ messageId: last.id, kind: 'sent', readers: [], unreaders: [], total: 1 })
  return out
}
