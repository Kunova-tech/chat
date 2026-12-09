import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { useMe } from '../api/account'
import type { CalendarEvent } from '../api/calendar'
import { eventChatName } from './chatName'
import { addDays, dayHeading, eventTone, formatTimeRange, isPast, monthHeading, sameDay, startOfDay, startOfWeek, weekRangeLabel } from './dates'
import { JoinButton } from './JoinButton'
import { RespondButtons } from './RespondButtons'
import { useMyConversations } from './useMyConversations'

interface Props {
  events: CalendarEvent[]
  /** 列表从哪天开始（0 点）：更早开始、还没结束的事件放在这一天 */
  from: Date
  now: number
  /** 点了事件；带着被点的按钮（电脑上详情贴着它弹出） */
  onOpen: (event: CalendarEvent, from?: HTMLElement) => void
  /** 没有事件也要列出来的日子（手机上的今天和选中的那天），写「没有事件」 */
  keepDays?: Date[]
  /** 列表拉到哪天为止（不含）。给了就像谷歌日历：一整周都没有事件的，写一行「12月14日 – 20日」，空的几周也滑得过去 */
  to?: Date
}

/** 列表里的一行：有事件（或要留着）的一天，或者一整周（不满一周的是这段的头尾）都没事件 */
type Row = { kind: 'day'; key: number } | { kind: 'week'; key: number; last: Date }

/**
 * 日程列表（手机上、电脑上的「日程」视图）：换月时有一条粘在顶上的月份标题；每天一行，左边是星期和大号日期（今天是实心圆），
 * 右边是这天的事件卡片，每天里按开始时间排；没有事件的日子不显示（keepDays 里的除外，写「没有事件」）。
 * 每一行带着 data-day（那天 0 点的毫秒数），手机上往上加载更早的时候靠它让眼前这一行停在原处
 */
export function AgendaList({ events, from, now, onOpen, keepDays = [], to }: Props) {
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
  for (const d of keepDays) {
    const key = startOfDay(d).getTime()
    if (key >= from.getTime() && !groups.has(key)) groups.set(key, [])
  }
  const days = [...groups.keys()].sort((a, b) => a - b)
  const rows: Row[] = []
  if (to) {
    // 一周一周走（第一段从 from 到那周日，最后一段到 to 前一天）：这周有要列的日子就列出来，没有就一行日期范围
    let i = 0
    for (let w = startOfDay(from); w < to; ) {
      const next = addDays(startOfWeek(w), 7)
      const end = next < to ? next : to
      const start = i
      while (i < days.length && days[i] < end.getTime()) rows.push({ kind: 'day', key: days[i++] })
      if (i === start) rows.push({ kind: 'week', key: w.getTime(), last: addDays(end, -1) })
      w = end
    }
    while (i < days.length) rows.push({ kind: 'day', key: days[i++] })
  } else {
    for (const key of days) rows.push({ kind: 'day', key })
  }
  return (
    <div className="cal-agenda">
      {rows.map((row, i) => {
        const day = new Date(row.key)
        const previous = i > 0 ? new Date(rows[i - 1].key) : null
        const newMonth = !previous || previous.getMonth() !== day.getMonth() || previous.getFullYear() !== day.getFullYear()
        if (row.kind === 'week') {
          return (
            <Fragment key={`w${row.key}`}>
              {newMonth && <h2 className="cal-agenda-month">{monthHeading(day, i18n.language)}</h2>}
              <p className="cal-agenda-week" data-day={row.key}>
                {weekRangeLabel(day, row.last, i18n.language)}
              </p>
            </Fragment>
          )
        }
        const key = row.key
        const isToday = sameDay(day, today)
        return (
          <Fragment key={key}>
            {newMonth && <h2 className="cal-agenda-month">{monthHeading(day, i18n.language)}</h2>}
            <section className="cal-agenda-day" data-day={key} aria-label={dayHeading(day, today, t, i18n.language)}>
              <div className={`cal-agenda-date${isToday ? ' is-today' : ''}`} aria-hidden="true">
                <span className="cal-agenda-weekday">{t(`calendar.weekdays.${day.getDay()}`)}</span>
                <span className="cal-agenda-num">{day.getDate()}</span>
              </div>
              {groups.get(key)!.length === 0 && <p className="cal-agenda-none">{t('calendar.noEventsDay')}</p>}
              <ul>
                {groups.get(key)!.map((e) => (
                  <li key={`${e.eventId}${e.start}`} className={`cal-agenda-item cal-tone-${eventTone(e)}${isPast(e, now) ? ' is-past' : ''}`}>
                    <button type="button" className="cal-agenda-open" onClick={(c) => onOpen(e, c.currentTarget)}>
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
          </Fragment>
        )
      })}
    </div>
  )
}
