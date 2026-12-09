import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useCalendarEvents, useCalendarSettings, type CalendarEvent } from '../api/calendar'
import { addDays, formatTimeRange, startOfDay } from './dates'
import { eventTitle } from './kindText'

/**
 * 日历左栏下面两块（2026-12 改版草图）：「今天」的日程（时间 · 地点或组织者，点了打开详情），
 * 「我的状态」写工作时间，点了去个人资料里改
 */
export function TodaySide({ now, shown, onOpen }: {
  now: number
  /** 主视图正在看的事件；它的范围包括今天时直接用它，不再单独去拉 */
  shown: { from: Date; to: Date; events: CalendarEvent[]; ready: boolean }
  onOpen: (event: CalendarEvent, from?: HTMLElement) => void
}) {
  const { t, i18n } = useTranslation()
  const from = startOfDay(new Date(now))
  const to = addDays(from, 1)
  const covered = shown.from <= from && shown.to >= to
  const own = useCalendarEvents(from.toISOString(), to.toISOString(), !covered)
  const settings = useCalendarSettings().data
  const ready = covered ? shown.ready : own.isSuccess
  const events = (covered ? shown.events : (own.data ?? []))
    .filter((e) => new Date(e.start) < to && new Date(e.end) > from)
    .filter((e) => e.myResponse !== 'declined')
    .sort((a, b) => a.start.localeCompare(b.start))
  return (
    <>
      <section className="cal-today" aria-labelledby="cal-today-title">
        <h3 className="cal-side-title" id="cal-today-title">
          {t('calendar.today')}
        </h3>
        {ready && events.length === 0 && <p className="cal-today-none">{t('calendar.todayNone')}</p>}
        <ul>
          {events.map((e) => (
            <li key={`${e.eventId}-${e.start}`}>
              <button type="button" className="cal-today-item" onClick={(ev) => onOpen(e, ev.currentTarget)}>
                <span className="cal-today-name name-clip">{eventTitle(e, t)}</span>
                <span className="cal-today-meta name-clip">
                  {[e.allDay ? t('calendar.allDay') : formatTimeRange(e, i18n.language), e.locationName || e.organizer.displayName]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {settings && (
        <section className="cal-status-box" aria-labelledby="cal-status-title">
          <h3 className="cal-side-title" id="cal-status-title">
            {t('calendar.myStatus')}
          </h3>
          <Link to="/settings/profile" className="cal-work-hours">
            {t('calendar.workHoursLine', { start: settings.workStart.slice(0, 5), end: settings.workEnd.slice(0, 5) })}
          </Link>
        </section>
      )}
    </>
  )
}
