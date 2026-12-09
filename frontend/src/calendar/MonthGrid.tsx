import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '../api/calendar'
import { Dialog } from '../ui/Dialog'
import { rectOf, type AnchorRect } from './anchor'
import { KindIcon } from './kinds'
import { eventTitle, kindClass } from './kindText'
import { dayLabel, eventsOnDay, eventTone, formatTime, isPast, monthDays, sameDay, startOfDay } from './dates'

interface Props {
  /** 看的是哪个月（这个月 1 号所在那周的周一起，一共 6 周） */
  date: Date
  events: CalendarEvent[]
  now: number
  showWeekends: boolean
  /** 点了事件；带着被点的元素，详情贴着它弹出 */
  onOpen: (event: CalendarEvent, from?: HTMLElement) => void
  /** 点了日期数字：去看那一天 */
  onOpenDay: (day: Date) => void
  /** 点了格子里的空白：给那天快速新建一个全天事件 */
  onCreate: (day: Date, anchor: AnchorRect) => void
  /** 手机上：星期只写一个字（一 二 三，英文 M T W），格子窄 */
  compact?: boolean
}

/** 每格最多放几个，多的收进「还有 N 个」 */
const LIMIT = 3

type Item = { kind: 'chip'; event: CalendarEvent } | { kind: 'timed'; event: CalendarEvent; startMin: number }

/** 这一天的事件：全天和跨天的先（色块），有钟点的按开始时间排在后面 */
function itemsOf(day: Date, events: CalendarEvent[]): Item[] {
  const { allDay, timed } = eventsOnDay(day, events)
  return [
    ...allDay.map((event): Item => ({ kind: 'chip', event })),
    ...[...timed].sort((a, b) => a.startMin - b.startMin).map((s): Item => ({ kind: 'timed', event: s.event, startMin: s.startMin })),
  ]
}

/** 月视图：6 行 × 7 列（关了周末是 5 列），每格里是这天的事件 */
export function MonthGrid({ date, events: allEvents, now, showWeekends, onOpen, onOpenDay, onCreate, compact = false }: Props) {
  // 手机上的月视图格子太小：工作地点（每天一行「在家」）不放进来，像谷歌一样；日、周、日程里照常有
  const events = compact ? allEvents.filter((e) => e.kind !== 'working_location') : allEvents
  const { t, i18n } = useTranslation()
  const [more, setMore] = useState<Date | null>(null)
  const today = new Date(now)
  const all = monthDays(date)
  const days = showWeekends ? all : all.filter((d) => d.getDay() !== 0 && d.getDay() !== 6)
  const heads = days.slice(0, showWeekends ? 7 : 5)

  const row = (item: Item, close?: () => void) => {
    const e = item.event
    const past = isPast(e, now) ? ' is-past' : ''
    const open = (el: HTMLElement) => {
      close?.()
      onOpen(e, close ? undefined : el)
    }
    if (item.kind === 'chip') {
      return (
        <button key={`${e.eventId}${e.start}`} type="button" className={`cal-chip cal-tone-${eventTone(e)}${kindClass(e)}${past}`} title={eventTitle(e, t)} onClick={(c) => open(c.currentTarget)}>
          <KindIcon kind={e.kind} done={e.done} />
          <span className="name-clip">{eventTitle(e, t)}</span>
        </button>
      )
    }
    return (
      <button key={`${e.eventId}${e.start}`} type="button" className={`cal-month-timed${kindClass(e)}${past}`} title={eventTitle(e, t)} onClick={(c) => open(c.currentTarget)}>
        {e.kind === 'event' ? <span className={`cal-month-dot cal-tone-${eventTone(e)}`} aria-hidden="true" /> : <KindIcon kind={e.kind} done={e.done} />}
        <span className="cal-month-time">{formatTime(new Date(e.start), i18n.language)}</span>
        <span className="name-clip">{eventTitle(e, t)}</span>
      </button>
    )
  }

  return (
    <div className="cal-month" style={{ ['--cal-days' as string]: heads.length }}>
      <div className="cal-month-head">
        {heads.map((d) => (
          <span key={d.getDay()} className="cal-month-weekday">
            {t(`calendar.${compact ? 'weekdayInitials' : 'weekdays'}.${d.getDay()}`)}
          </span>
        ))}
      </div>
      <div className="cal-month-body">
        {days.map((day) => {
          const items = itemsOf(day, events)
          const isToday = sameDay(day, today)
          const hidden = items.length - LIMIT
          return (
            <div
              key={day.getTime()}
              className={`cal-month-cell${day.getMonth() !== date.getMonth() ? ' is-outside' : ''}${isToday ? ' is-today' : ''}`}
              data-date={startOfDay(day).getTime()}
              onClick={(e) => {
                // 点在空白处（不是按钮上）才是新建
                if ((e.target as HTMLElement).closest('button')) return
                onCreate(day, rectOf(e.currentTarget))
              }}
            >
              <button
                type="button"
                className="cal-day-num"
                aria-current={isToday ? 'date' : undefined}
                aria-label={t('calendar.openDay', { date: dayLabel(day, t, i18n.language) })}
                onClick={() => onOpenDay(day)}
              >
                {day.getDate()}
              </button>
              <div className="cal-month-items">
                {items.slice(0, LIMIT).map((item) => row(item))}
                {hidden > 0 && (
                  <button type="button" className="cal-month-more" onClick={() => setMore(day)}>
                    {t('calendar.moreCount', { count: hidden })}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {more && (
        <Dialog open className="cal-more-dialog" title={t('calendar.dayEvents', { date: dayLabel(more, t, i18n.language) })} onClose={() => setMore(null)}>
          <div className="cal-month-items cal-month-all">{itemsOf(more, events).map((item) => row(item, () => setMore(null)))}</div>
        </Dialog>
      )}
    </div>
  )
}
