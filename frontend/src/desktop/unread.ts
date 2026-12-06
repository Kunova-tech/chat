import type { Conversation } from '../api/types'

/** 任务栏角标的数字：聊天和所有团队的频道里，没设成「不通知」的会话的未读数加起来 */
export function totalUnread(lists: (Conversation[] | undefined)[]): number {
  let total = 0
  for (const list of lists) {
    for (const c of list ?? []) {
      if (c.notifyLevel !== 'none') total += c.unreadCount
    }
  }
  return total
}
