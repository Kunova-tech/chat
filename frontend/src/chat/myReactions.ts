// 点表情回应马上显示，不等服务器：刚点的先记在这里，画的时候盖在服务器给的回应上；服务器回了就拿掉，没成功也拿掉（变回原来的）。
// 不直接改 messageStore 里的消息：那里只放服务器给的，推送、补拉随时会换掉，改了会闪
import { useMemo } from 'react'
import { create } from 'zustand'
import type { Message, Reaction } from '../api/types'

/** 消息 id → 我刚点成什么样：一个表情，null 是去掉了。每人每条消息只有一个（服务器也是这样） */
export const useMyReactions = create<{ byMessage: Record<string, { emoji: string | null }> }>()(() => ({ byMessage: {} }))

/** 我的回应换成 emoji 以后的样子。已经是这样就原样返回（顺序不变） */
export function withMine(reactions: Reaction[], emoji: string | null, meId: string): Reaction[] {
  const now = reactions.filter((r) => r.userIds.includes(meId))
  if (emoji === null ? now.length === 0 : now.length === 1 && now[0].emoji === emoji) return reactions
  const next = reactions
    .map((r) => {
      if (r.emoji === emoji) return r.userIds.includes(meId) ? r : { ...r, userIds: [...r.userIds, meId] }
      return r.userIds.includes(meId) ? { ...r, userIds: r.userIds.filter((id) => id !== meId) } : r
    })
    .filter((r) => r.userIds.length > 0)
  return emoji === null || next.some((r) => r.emoji === emoji) ? next : [...next, { emoji, userIds: [meId] }]
}

function shown<M extends Pick<Message, 'reactions'>>(message: M, mine: { emoji: string | null } | undefined, meId: string): M {
  if (!mine) return message
  const reactions = withMine(message.reactions, mine.emoji, meId)
  return reactions === message.reactions ? message : { ...message, reactions }
}

/** 现在画出来的样子（刚点的算上） */
export const shownMessage = (message: Message, meId: string): Message =>
  shown(message, useMyReactions.getState().byMessage[message.id], meId)

/** 同上，在组件里用 */
export function useShownMessage<M extends Message | undefined>(message: M, meId: string | undefined): M {
  const mine = useMyReactions((s) => (message ? s.byMessage[message.id] : undefined))
  return useMemo(() => (message && meId ? (shown(message, mine, meId) as M) : message), [message, mine, meId])
}

const queues = new Map<string, Promise<unknown>>()

/** 先显示 emoji（null 是去掉），再告诉服务器。同一条消息连着点几下的一个一个来，最后一下的结果算数 */
export async function reactWith(messageId: string, emoji: string | null, work: () => Promise<void>): Promise<void> {
  const mine = { emoji }
  useMyReactions.setState((s) => ({ byMessage: { ...s.byMessage, [messageId]: mine } }))
  const before = queues.get(messageId)
  const turn = before ? before.catch(() => {}).then(work) : work()
  queues.set(messageId, turn)
  try {
    await turn
  } finally {
    if (queues.get(messageId) === turn) queues.delete(messageId)
    // 后来又点了别的：留着后来的
    useMyReactions.setState((s) => {
      if (s.byMessage[messageId] !== mine) return s
      const { [messageId]: _, ...rest } = s.byMessage
      return { byMessage: rest }
    })
  }
}
