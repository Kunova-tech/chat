import type { TFunction } from 'i18next'
import type { CalendarEvent } from '../api/calendar'
import type { ConversationChoice } from './useMyConversations'

/**
 * 事件挂的聊天叫什么：和聊天列表里一样（私聊是对方的名字，没起名的小群是成员的名字）。
 * 接口里私聊的 title 是空的；会话不在我的列表里时，用参加的人的名字（我不是组织者就用组织者的名字）
 */
export function eventChatName(
  event: CalendarEvent,
  choices: ConversationChoice[],
  meId: string | undefined,
  t: TFunction,
): string {
  const c = event.conversation
  if (!c) return ''
  if (c.kind === 'channel') return `# ${c.title ?? ''}`
  if (c.title) return c.title
  const mine = choices.find((x) => x.id === c.id)
  if (mine) return mine.label
  const names =
    event.organizer.id === meId
      ? event.attendees.map((a) => a.displayName)
      : [event.organizer.displayName]
  return names.length > 0 ? names.join(t('chat.nameSeparator')) : t('calendar.chat')
}
