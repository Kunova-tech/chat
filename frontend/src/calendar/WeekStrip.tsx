import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '../api/calendar'
import { addDays, dateParam, dayLabel, lastDayOf, sameDay, startOfDay, startOfWeek } from './dates'
import { useSwipe } from './useSwipe'

interface Props {
  /** 选中的那天（3 天视图是三天里的第一天） */
  date: Date
  /** 主视图一次看几天：日程和日视图 1 天，3 天视图 3 天（后两天淡淡地标出来） */
  span: number
  now: number
  /** 这一周的事件：有事件的日子下面一个小点 */
  events: CalendarEvent[]
  onPick: (day: Date) => void
  /** 左右滑：-1 上一周，1 下一周 */
  onStep: (direction: 1 | -1) => void
}

/**
 * 手机日历顶上的一周（像 Teams）：一排周一到周日，选中的那天是实心圆，今天的字是紫色，
 * 有事件的日子下面一个小点。点一天就看那天，左右滑换一周
 */
export function WeekStrip({ date, span, now, events, onPick, onStep }: Props) {
  const { t, i18n } = useTranslation()
  const today = new Date(now)
  const first = startOfWeek(date)
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i))
  const busy = new Set<string>()
  // 跨好几天的事件每天都点上；只算这一周里的日子（很长的事件不用一天天数过去）
  const weekEnd = days[6]
  for (const e of events) {
    const last = e.allDay ? startOfDay(lastDayOf(e)) : startOfDay(new Date(new Date(e.end).getTime() - 1))
    const from = startOfDay(new Date(e.start))
    for (let d = from < first ? first : from; d <= last && d <= weekEnd; d = addDays(d, 1)) busy.add(dateParam(d))
  }
  const shownTo = addDays(date, span)
  const swipe = useSwipe(onStep)

  return (
    <div className="cal-strip" role="group" aria-label={t('calendar.week')} {...swipe}>
      {days.map((d) => {
        const selected = sameDay(d, date)
        const inSpan = !selected && d > date && d < shownTo
        const isToday = sameDay(d, today)
        return (
          <button
            key={d.getTime()}
            type="button"
            className={['cal-strip-day', selected && 'is-selected', inSpan && 'is-in-span', isToday && 'is-today'].filter(Boolean).join(' ')}
            data-date={dateParam(d)}
            aria-label={`${dayLabel(d, t, i18n.language)}${busy.has(dateParam(d)) ? t('calendar.hasEvents') : ''}`}
            aria-pressed={selected}
            aria-current={isToday ? 'date' : undefined}
            onClick={() => onPick(d)}
          >
            <span className="cal-strip-weekday" aria-hidden="true">
              {t(`calendar.weekdayInitials.${d.getDay()}`)}
            </span>
            <span className="cal-strip-num" aria-hidden="true">
              {d.getDate()}
            </span>
            <span className={`cal-strip-dot${busy.has(dateParam(d)) ? ' is-on' : ''}`} aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
