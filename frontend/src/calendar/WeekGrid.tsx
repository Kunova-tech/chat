import { useLayoutEffect, useRef, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '../api/calendar'
import {
  canJoin,
  eventsOnDay,
  eventTone,
  FIRST_HOUR,
  formatTime,
  HOUR_PX,
  layoutOverlaps,
  minutesAtOffset,
  sameDay,
  startOfDay,
  type DaySegment,
} from './dates'
import { JoinButton } from './JoinButton'
import { RespondButtons } from './RespondButtons'

interface Props {
  /** 要显示的几天：周视图 7 天，日视图 1 天 */
  days: Date[]
  events: CalendarEvent[]
  now: number
  /** 点了空白的格子：那一刻（半小时对齐） */
  onCreate: (start: Date) => void
  onOpen: (event: CalendarEvent) => void
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)

/** 周视图和日视图：左边是 0–24 点，上面是每天的标题和全天事件，中间是事件方块。重叠的并排 */
export function WeekGrid({ days, events, now, onCreate, onOpen }: Props) {
  const { t, i18n } = useTranslation()
  const scroller = useRef<HTMLDivElement>(null)
  const today = new Date(now)
  const dayKey = days.map((d) => d.getTime()).join(',')

  // 换了一周（或换了视图）先滚到上午 8 点（8:00 的字紧挨在粘住的日期条下面，整个露出来；上面一格的字被条盖住），全天的 0–24 点往上下滚就能看到
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = FIRST_HOUR * HOUR_PX - 24
  }, [dayKey])

  const perDay = days.map((day) => ({ day, ...eventsOnDay(day, events) }))
  const hasAllDay = perDay.some((d) => d.allDay.length > 0)

  return (
    <div className="cal-grid" ref={scroller} style={{ ['--cal-days' as string]: days.length }}>
      <div className="cal-grid-head">
        <div className="cal-gutter" />
        {perDay.map(({ day }) => {
          const isToday = sameDay(day, today)
          return (
            <div key={day.getTime()} className={`cal-day-head${isToday ? ' is-today' : ''}`}>
              <span className="cal-day-name">{t(`calendar.weekdays.${day.getDay()}`)}</span>
              <span className="cal-day-num" aria-current={isToday ? 'date' : undefined}>
                {day.getDate()}
              </span>
            </div>
          )
        })}
        {hasAllDay && (
          <>
            <div className="cal-gutter cal-allday-label">{t('calendar.allDay')}</div>
            {perDay.map(({ day, allDay }) => (
              <div key={day.getTime()} className="cal-allday-cell">
                {allDay.map((e) => (
                  <button
                    key={`${e.eventId}${e.start}`}
                    type="button"
                    className={`cal-chip cal-tone-${eventTone(e)}`}
                    title={e.title}
                    onClick={() => onOpen(e)}
                  >
                    <span className="name-clip">{e.title}</span>
                  </button>
                ))}
              </div>
            ))}
          </>
        )}
      </div>

      <div className="cal-grid-body" style={{ height: 24 * HOUR_PX }}>
        <div className="cal-gutter cal-hours" aria-hidden="true">
          {HOURS.map((h) => (
            <div key={h} className="cal-hour" style={{ top: h * HOUR_PX }}>
              {h === 0 ? '' : formatTime(new Date(2000, 0, 1, h), i18n.language)}
            </div>
          ))}
        </div>
        {perDay.map(({ day, timed }) => {
          const isToday = sameDay(day, today)
          const nowMin = today.getHours() * 60 + today.getMinutes()
          return (
            <div
              key={day.getTime()}
              className={`cal-col${isToday ? ' is-today' : ''}`}
              data-date={startOfDay(day).getTime()}
              onClick={(e: MouseEvent<HTMLDivElement>) => {
                const rect = e.currentTarget.getBoundingClientRect()
                const minutes = minutesAtOffset(e.clientY - rect.top)
                onCreate(new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60))
              }}
            >
              {layoutOverlaps(timed).map(({ item, col, cols }) => (
                <EventBlock key={`${item.event.eventId}${item.event.start}`} segment={item} col={col} cols={cols} now={now} onOpen={onOpen} />
              ))}
              {isToday && <div className="cal-now" style={{ top: (nowMin / 60) * HOUR_PX }} aria-hidden="true" />}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function EventBlock({ segment, col, cols, now, onOpen }: { segment: DaySegment; col: number; cols: number; now: number; onOpen: (e: CalendarEvent) => void }) {
  const { i18n } = useTranslation()
  const { event, startMin, endMin } = segment
  const height = Math.max(((endMin - startMin) / 60) * HOUR_PX, 22)
  const tone = eventTone(event)
  // 方块高度决定放什么：够高（≥ 64）标题和时间两行、按钮在下面；一小时左右（≥ 44）标题和时间一行、按钮在下面；
  // 再矮就只有一行，只有「加入」放在右边（回复在详情里）
  const size = height >= 64 ? 'roomy' : height >= 44 ? 'compact' : 'short'
  const joinable = canJoin(event, now)
  return (
    <div
      className={`cal-ev cal-tone-${tone} is-${size}`}
      style={{
        top: (startMin / 60) * HOUR_PX,
        height,
        left: `calc(${(col / cols) * 100}% + 1px)`,
        width: `calc(${100 / cols}% - 3px)`,
      }}
      // 方块上的点击不要穿透到下面的格子（那是新建）
      onClick={(e) => e.stopPropagation()}
    >
      <button type="button" className="cal-ev-open" onClick={() => onOpen(event)} title={event.title}>
        <span className="cal-ev-title">{event.title}</span>
        <span className="cal-ev-time">{formatTime(new Date(event.start), i18n.language)}</span>
      </button>
      {(joinable || size !== 'short') && (
        <div className="cal-ev-actions">
          {joinable ? <JoinButton event={event} now={now} compact /> : <RespondButtons event={event} compact />}
        </div>
      )}
    </div>
  )
}
