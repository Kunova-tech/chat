import { useQueryClient } from '@tanstack/react-query'
import { applyListOrder, clearListOrder, listKeyOf, pinConversation, saveListOrder, upsertConversation } from '../api/conversations'
import type { Conversation } from '../api/types'

/** 置顶的会话按 pinPosition 从小到大排（越小越靠上），没有位置的放最后 */
export function byPinPosition(a: Conversation, b: Conversation): number {
  if (a.pinPosition === null && b.pinPosition === null) return 0
  if (a.pinPosition === null) return 1
  if (b.pinPosition === null) return -1
  return a.pinPosition - b.pinPosition
}

/** 先在本地算一个临时位置：放到 afterId 后面（null 是最上面），夹在前后两个之间。服务器的答案回来再覆盖 */
function positionAfter(pinned: Conversation[], afterId: string | null): number {
  const positions = pinned.map((c) => c.pinPosition ?? 0)
  if (afterId === null) return positions.length ? positions[0] - 1 : 0
  const index = pinned.findIndex((c) => c.id === afterId)
  if (index < 0) return positions.length ? positions[0] - 1 : 0
  const before = positions[index]
  return index + 1 < positions.length ? (before + positions[index + 1]) / 2 : before + 1
}

/** 先改缓存再发请求，失败就退回原样并提示 */
function useOptimisticPin(teamId: string | null, onError?: () => void) {
  const client = useQueryClient()
  const key = listKeyOf(teamId)
  return (
    conversationId: string,
    optimistic: (list: Conversation[]) => Conversation | null,
    pinned: boolean,
    afterId?: string | null,
  ) => {
    const before = client.getQueryData<Conversation[]>(key)
    const target = before && optimistic(before)
    if (before && target) client.setQueryData<Conversation[]>(key, before.map((c) => (c.id === conversationId ? target : c)))
    pinConversation(conversationId, pinned, afterId)
      .then((saved) => upsertConversation(client, saved))
      .catch(() => {
        client.setQueryData(key, before)
        // 退回去的是旧快照，这期间到的新消息、未读数会被盖掉，再拉一次补回来
        void client.invalidateQueries({ queryKey: key })
        onError?.()
      })
  }
}

/** 把置顶的会话拖到 afterId 后面（null 是最上面） */
export function useMovePinned(teamId: string | null, onError?: () => void) {
  const send = useOptimisticPin(teamId, onError)
  return (conversationId: string, afterId: string | null) =>
    send(
      conversationId,
      (list) => {
        const me = list.find((c) => c.id === conversationId)
        if (!me) return null
        const others = list.filter((c) => c.pinned && c.id !== conversationId).sort(byPinPosition)
        return { ...me, pinned: true, pinPosition: positionAfter(others, afterId) }
      },
      true,
      afterId,
    )
}

/** 取消置顶 */
export function useUnpin(teamId: string | null, onError?: () => void) {
  const send = useOptimisticPin(teamId, onError)
  return (conversationId: string) =>
    send(
      conversationId,
      (list) => {
        const me = list.find((c) => c.id === conversationId)
        return me ? { ...me, pinned: false, pinPosition: null } : null
      },
      false,
    )
}

/**
 * 下面那一组的手动顺序（teamId 为 null 是聊天的「最近」，不然是这个团队的「频道」）：save 存整份新顺序，clear 回到默认顺序。
 * 先改缓存再发请求，失败就退回原样并提示
 */
export function useListOrder(teamId: string | null, onError?: () => void) {
  const client = useQueryClient()
  const key = listKeyOf(teamId)
  const run = (ids: string[], call: () => Promise<unknown>) => {
    const before = client.getQueryData<Conversation[]>(key)
    applyListOrder(client, teamId, ids)
    call().catch(() => {
      client.setQueryData(key, before)
      void client.invalidateQueries({ queryKey: key })
      onError?.()
    })
  }
  return {
    save: (ids: string[]) => run(ids, () => saveListOrder(teamId, ids)),
    clear: () => run([], () => clearListOrder(teamId)),
  }
}
