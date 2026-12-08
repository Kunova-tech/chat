import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import type { CalendarEvent } from '../api/calendar'
import { eventChatName } from './chatName'
import { dayHeading, eventTone, formatTimeRange, startOfDay } from './dates'
import { JoinButton } from './JoinButton'
import { RespondButtons } from './RespondButtons'
import { useMyConversations } from './useMyConversations'

interface Props {
  events: CalendarEvent[]
  /** 列表从哪天开始（今天 0 点）：更早开始、还没结束的事件放在这一天 */
  from: Date
  now: number
  onOpen: (event: CalendarEvent) => void
}

/** 手机上的日程列表：按天分组（今天、明天、再往后是日期），每天里按开始时间排；没有事件的日子不显示 */
export function AgendaList({ events, from, now, onOpen }: Props) {
  const { t, i18n } = useTranslation()
  const me = useMe().data
  const choices = useMyConversations()
  const today = new Date(now)
  const groups = new Map<number, CalendarEvent[]>()
  for (const e of events) {
    const day = startOfDay(new Date(e.start))
    const key = Math.max(day.getTime(), from.getTime())
    groups.set(key, [...(groups.get(key) ?? []), e])
  }
  const days = [...groups.keys()].sort((a, b) => a - b)
  return (
    <div className="cal-agenda">
      {days.map((key) => {
        const day = new Date(key)
        return (
          <section key={key} className="cal-agenda-day" aria-label={dayHeading(day, today, t, i18n.language)}>
            <h2 className="cal-agenda-heading">{dayHeading(day, today, t, i18n.language)}</h2>
            <ul>
              {groups.get(key)!.map((e) => (
                <li key={`${e.eventId}${e.start}`} className={`cal-agenda-item cal-tone-${eventTone(e)}`}>
                  <button type="button" className="cal-agenda-open" onClick={() => onOpen(e)}>
                    <span className="cal-agenda-time">{e.allDay ? t('calendar.allDay') : formatTimeRange(e, i18n.language)}</span>
                    <span className="cal-agenda-title">{e.title}</span>
                    {e.conversation && !e.online && (
                      <span className="cal-agenda-meta">{eventChatName(e, choices, me?.id, t)}</span>
                    )}
                  </button>
                  <div className="cal-agenda-actions">
                    <JoinButton event={e} now={now} />
                    <RespondButtons event={e} compact />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
