import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '../api/calendar'
import { addDays, sameDay, startOfDay, startOfWeek } from './dates'

/**
 * 手机日程上面的一周日期条（2026-12 改版草图）：星期一到星期日，选中的那天是紫色圆，有事件的日子下面一个小点，点一天日程就滚到那天
 */
export function WeekStrip({ date, now, events, onPick }: { date: Date; now: number; events: CalendarEvent[]; onPick: (d: Date) => void }) {
  const { t, i18n } = useTranslation()
  const first = startOfWeek(date)
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i))
  const today = new Date(now)
  const busy = (day: Date) => {
    const from = startOfDay(day).getTime()
    const to = addDays(day, 1).getTime()
    return events.some((e) => new Date(e.start).getTime() < to && new Date(e.end).getTime() > from)
  }
  return (
    <div className="cal-week-strip" role="group" aria-label={t('calendar.weekStrip')}>
      {days.map((day) => {
        const picked = sameDay(day, date)
        return (
          <button
            key={day.getTime()}
            type="button"
            className={`cal-week-day${picked ? ' is-picked' : ''}${sameDay(day, today) ? ' is-today' : ''}`}
            aria-pressed={picked}
            aria-label={day.toLocaleDateString(i18n.language, { month: 'long', day: 'numeric', weekday: 'long' })}
            onClick={() => onPick(day)}
          >
            <span className="cal-week-name">{t(`calendar.weekdayShort.${day.getDay()}`)}</span>
            <span className="cal-week-num">{day.getDate()}</span>
            <span className={`cal-week-dot${busy(day) ? ' is-on' : ''}`} aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
