import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { CalendarEvent } from '../api/calendar'
import type { AnchorRect } from './anchor'
import {
  addDays,
  atMinutes,
  canDrag,
  canJoin,
  dayLabel,
  DRAG_SNAP_MINUTES,
  eventsOnDay,
  eventTone,
  FIRST_HOUR,
  formatTime,
  HOUR_PX,
  isPast,
  layoutOverlaps,
  minutesAtOffset,
  minutesAtPixel,
  sameDay,
  snapMinutes,
  startOfDay,
  type DaySegment,
} from './dates'
import { JoinButton } from './JoinButton'
import { KindIcon } from './kinds'
import { eventTitle, kindClass } from './kindText'
import { RespondButtons } from './RespondButtons'

interface Props {
  /** 要显示的几天：周视图 7 天（或关了周末的 5 天），日视图 1 天 */
  days: Date[]
  events: CalendarEvent[]
  now: number
  /** 快速新建时格子上的虚线占位 */
  ghost: { start: Date; end: Date } | null
  /** 点了空白的格子（半小时）或拖选了一段（15 分钟对齐）：开始、结束、那一段在屏幕上的位置 */
  onCreate: (start: Date, end: Date, anchor: AnchorRect) => void
  /** 点了一个事件；带着被点的那个元素，详情贴着它弹出 */
  onOpen: (event: CalendarEvent, from?: HTMLElement) => void
  /** 点了日期上的数字：去看那一天 */
  onOpenDay: (day: Date) => void
  /** 拖动或拉长之后松手：事件新的开始和结束 */
  onReschedule: (event: CalendarEvent, start: Date, end: Date) => void
  /** 手机：只能点。点空格子新建（半小时），不拖选一段，也不能拖动事件（手指拖动是在滚动） */
  tapOnly?: boolean
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)
/** 鼠标动了不到这么多像素还算「点了一下」 */
const CLICK_SLOP = 4
const MIN_MINUTES = DRAG_SNAP_MINUTES
/** 全天那一行默认最多放几个，多的收起来 */
const ALL_DAY_LIMIT = 2

interface Selection {
  day: Date
  startMin: number
  endMin: number
}

interface Moving {
  eventId: string
  key: string
  start: Date
  end: Date
}

const keyOf = (e: CalendarEvent) => `${e.eventId}${e.start}`

/** 周视图和日视图：左边是 0–24 点，上面是每天的标题和全天事件，中间是事件方块。重叠的并排 */
export function WeekGrid({ days, events, now, ghost, onCreate, onOpen, onOpenDay, onReschedule, tapOnly = false }: Props) {
  const { t, i18n } = useTranslation()
  const scroller = useRef<HTMLDivElement>(null)
  const today = new Date(now)
  const dayKey = days.map((d) => d.getTime()).join(',')
  const [selection, setSelection] = useState<Selection | null>(null)
  const [moving, setMoving] = useState<Moving | null>(null)
  const [expanded, setExpanded] = useState(false)
  // 松手时要调用的最新的回调（拖动开始后，页面可能已经重新渲染过）
  const latest = useRef({ onCreate, onReschedule })
  useEffect(() => {
    latest.current = { onCreate, onReschedule }
  })
  // 拖动过的方块，松手后浏览器可能还会补一个 click：这一下不当成「打开详情」
  const dragged = useRef(false)

  // 换了一周（或换了视图）先滚到上午 8 点（8:00 的字紧挨在粘住的日期条下面，整个露出来；上面一格的字被条盖住），全天的 0–24 点往上下滚就能看到
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = FIRST_HOUR * HOUR_PX - 24
  }, [dayKey])

  // 拖动中的事件显示在新的位置
  const shown = moving
    ? events.map((e) => (e.eventId === moving.eventId ? { ...e, start: moving.start.toISOString(), end: moving.end.toISOString() } : e))
    : events
  const perDay = days.map((day) => ({ day, ...eventsOnDay(day, shown) }))
  const hasAllDay = perDay.some((d) => d.allDay.length > 0)
  const hiddenAllDay = Math.max(0, ...perDay.map((d) => d.allDay.length - ALL_DAY_LIMIT))

  // 拖动中的方块换了列会重新挂上，key 要一直用拖动前的
  const blockKey = (e: CalendarEvent) => (moving?.eventId === e.eventId ? moving.key : keyOf(e))
  const columns = () => Array.from(scroller.current?.querySelectorAll<HTMLElement>('.cal-col') ?? [])

  /** 在空白处按下：不动就是点一下（半小时），拖动就是拖选一段 */
  const startSelect = (e: ReactPointerEvent<HTMLDivElement>, day: Date) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.cal-ev')) return
    const col = e.currentTarget
    const x0 = e.clientX
    const y0 = e.clientY
    const anchorFor = (startMin: number, endMin: number): AnchorRect => {
      const rect = col.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top + (startMin / 60) * HOUR_PX, bottom: rect.top + (endMin / 60) * HOUR_PX }
    }
    const raw = (clientY: number) => minutesAtPixel(clientY - col.getBoundingClientRect().top)
    const from = raw(y0)
    let moved = false
    let range = { startMin: 0, endMin: 0 }
    const rangeAt = (clientY: number) => {
      const to = raw(clientY)
      let startMin = snapMinutes(Math.min(from, to))
      let endMin = snapMinutes(Math.max(from, to))
      if (endMin - startMin < MIN_MINUTES) endMin = startMin + MIN_MINUTES
      if (endMin > 24 * 60) {
        endMin = 24 * 60
        startMin = endMin - MIN_MINUTES
      }
      return { startMin, endMin }
    }
    const onMove = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < CLICK_SLOP) return
      // 手机上手指动了就是在滚动或横滑换天，不是点格子
      if (tapOnly) return finish(null)
      moved = true
      range = rangeAt(m.clientY)
      setSelection({ day, ...range })
    }
    const finish = (up: PointerEvent | null) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      setSelection(null)
      if (!up) return
      if (!moved) {
        const startMin = minutesAtOffset(y0 - col.getBoundingClientRect().top)
        range = { startMin, endMin: startMin + 30 }
      }
      latest.current.onCreate(atMinutes(day, range.startMin), atMinutes(day, range.endMin), anchorFor(range.startMin, range.endMin))
    }
    const onUp = (u: PointerEvent) => finish(u)
    const onCancel = () => finish(null)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    try {
      col.setPointerCapture?.(e.pointerId)
    } catch {
      // 拿不到捕获也行：上面的监听在 window 上
    }
  }

  /** 在事件方块上按下：自己的一次性事件可以拖到别的时间和别的天（move），或者拉下边改结束时间（resize） */
  const startDrag = (e: ReactPointerEvent<HTMLElement>, event: CalendarEvent, segment: DaySegment, mode: 'move' | 'resize') => {
    // 方块上的按下不要穿到下面的格子（那是拖选）
    e.stopPropagation()
    dragged.current = false
    if (tapOnly || e.button !== 0 || !canDrag(event) || (e.target as HTMLElement).closest('.cal-ev-actions')) return
    // 方块现在在哪一天的列里（跨天的事件每天有一段）
    const originDay = Number(e.currentTarget.closest<HTMLElement>('.cal-col')?.dataset.date ?? startOfDay(new Date(event.start)).getTime())
    const x0 = e.clientX
    const y0 = e.clientY
    const origStart = new Date(event.start)
    const origEnd = new Date(event.end)
    const durMin = (origEnd.getTime() - origStart.getTime()) / 60_000
    let moved = false
    let result: { start: Date; end: Date } = { start: origStart, end: origEnd }
    const onMove = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < CLICK_SLOP) return
      moved = true
      const deltaRaw = snapMinutes(((m.clientY - y0) / HOUR_PX) * 60)
      if (mode === 'resize') {
        const delta = Math.min(24 * 60 - segment.endMin, Math.max(MIN_MINUTES - durMin, deltaRaw))
        result = { start: origStart, end: new Date(origEnd.getTime() + delta * 60_000) }
      } else {
        const delta = Math.min(24 * 60 - segment.endMin, Math.max(-segment.startMin, deltaRaw))
        // 指针在哪一列：在所有列左边就是第一列，右边就是最后一列
        const list = columns()
        const hit =
          list.find((c) => {
            const r = c.getBoundingClientRect()
            return m.clientX >= r.left && m.clientX < r.right
          }) ?? (list.length > 0 && m.clientX < list[0].getBoundingClientRect().left ? list[0] : list.at(-1))
        const dayShift = hit ? Math.round((Number(hit.dataset.date) - originDay) / 86_400_000) : 0
        const start = new Date(addDays(origStart, dayShift).getTime() + delta * 60_000)
        result = { start, end: new Date(start.getTime() + durMin * 60_000) }
      }
      setMoving({ eventId: event.eventId, key: keyOf(event), ...result })
    }
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      setMoving(null)
      if (!moved) return
      dragged.current = true
      const changed = result.start.getTime() !== origStart.getTime() || result.end.getTime() !== origEnd.getTime()
      if (commit && changed) latest.current.onReschedule(event, result.start, result.end)
    }
    const onUp = () => finish(true)
    const onCancel = () => finish(false)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  return (
    <div className="cal-grid" ref={scroller} style={{ ['--cal-days' as string]: days.length }}>
      <div className="cal-grid-head">
        <div className="cal-gutter" />
        {perDay.map(({ day }) => {
          const isToday = sameDay(day, today)
          return (
            <div key={day.getTime()} className={`cal-day-head${isToday ? ' is-today' : ''}`}>
              <span className="cal-day-name">{t(`calendar.weekdays.${day.getDay()}`)}</span>
              <button
                type="button"
                className="cal-day-num"
                aria-current={isToday ? 'date' : undefined}
                aria-label={t('calendar.openDay', { date: dayLabel(day, t, i18n.language) })}
                onClick={() => onOpenDay(day)}
              >
                {day.getDate()}
              </button>
            </div>
          )
        })}
        {hasAllDay && (
          <>
            <div className="cal-gutter cal-allday-label">
              {t('calendar.allDay')}
              {hiddenAllDay > 0 && (
                <button type="button" className="cal-allday-toggle" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                  {expanded ? t('calendar.collapse') : t('calendar.moreCount', { count: hiddenAllDay })}
                </button>
              )}
            </div>
            {perDay.map(({ day, allDay }) => (
              <div key={day.getTime()} className="cal-allday-cell">
                {(expanded ? allDay : allDay.slice(0, ALL_DAY_LIMIT)).map((e) => (
                  <button
                    key={keyOf(e)}
                    type="button"
                    className={`cal-chip cal-tone-${eventTone(e)}${kindClass(e)}${isPast(e, now) ? ' is-past' : ''}`}
                    title={eventTitle(e, t)}
                    onClick={(c) => onOpen(e, c.currentTarget)}
                  >
                    <KindIcon kind={e.kind} done={e.done} />
                    <span className="name-clip">{eventTitle(e, t)}</span>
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
          const mark = selection && sameDay(selection.day, day) ? selection : null
          const ghostHere = ghost && sameDay(ghost.start, day) ? ghost : null
          const ghostStart = ghostHere ? ghostHere.start.getHours() * 60 + ghostHere.start.getMinutes() : 0
          const ghostEnd = ghostHere ? ghostStart + (ghostHere.end.getTime() - ghostHere.start.getTime()) / 60_000 : 0
          return (
            <div
              key={day.getTime()}
              className={`cal-col${isToday ? ' is-today' : ''}`}
              data-date={startOfDay(day).getTime()}
              onPointerDown={(e) => startSelect(e, day)}
            >
              {layoutOverlaps(timed).map(({ item, col, cols }) => (
                <EventBlock
                  key={blockKey(item.event)}
                  segment={item}
                  col={col}
                  cols={cols}
                  now={now}
                  dragging={moving?.eventId === item.event.eventId}
                  movable={!tapOnly}
                  onOpen={(e, el) => {
                    if (dragged.current) dragged.current = false
                    else onOpen(e, el)
                  }}
                  onDrag={startDrag}
                />
              ))}
              {mark && (
                <div
                  className="cal-ghost"
                  style={{ top: (mark.startMin / 60) * HOUR_PX, height: ((mark.endMin - mark.startMin) / 60) * HOUR_PX }}
                  aria-hidden="true"
                />
              )}
              {!mark && ghostHere && (
                <div
                  className="cal-ghost"
                  data-ghost
                  style={{ top: (ghostStart / 60) * HOUR_PX, height: Math.max(((ghostEnd - ghostStart) / 60) * HOUR_PX, 18) }}
                >
                  {t('calendar.untitled')}
                </div>
              )}
              {isToday && <div className="cal-now" style={{ top: (nowMin / 60) * HOUR_PX }} aria-hidden="true" />}
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface BlockProps {
  segment: DaySegment
  col: number
  cols: number
  now: number
  dragging: boolean
  /** 手机上不能拖：不显示能拖的样子和下边的拉手 */
  movable: boolean
  onOpen: (e: CalendarEvent, from: HTMLElement) => void
  onDrag: (e: ReactPointerEvent<HTMLElement>, event: CalendarEvent, segment: DaySegment, mode: 'move' | 'resize') => void
}

function EventBlock({ segment, col, cols, now, dragging, movable, onOpen, onDrag }: BlockProps) {
  const { t, i18n } = useTranslation()
  const { event, startMin, endMin } = segment
  const height = Math.max(((endMin - startMin) / 60) * HOUR_PX, 22)
  const tone = eventTone(event)
  // 方块高度决定放什么：够高（≥ 64）标题和时间两行、按钮在下面；一小时左右（≥ 44）标题和时间一行、按钮在下面；
  // 再矮就只有一行「标题, 10:00」，只有「加入」放在右边（回复在详情里）
  const size = height >= 64 ? 'roomy' : height >= 44 ? 'compact' : 'short'
  const joinable = canJoin(event, now)
  const draggable = movable && canDrag(event)
  const series = event.canEdit && event.recurrence !== 'none'
  const time =
    size === 'short'
      ? formatTime(new Date(event.start), i18n.language)
      : `${formatTime(new Date(event.start), i18n.language)} – ${formatTime(new Date(event.end), i18n.language)}`
  return (
    <div
      className={`cal-ev cal-tone-${tone}${kindClass(event)} is-${size}${draggable ? ' is-draggable' : ''}${dragging ? ' is-dragging' : ''}${isPast(event, now) ? ' is-past' : ''}`}
      style={{
        top: (startMin / 60) * HOUR_PX,
        height,
        left: `calc(${(col / cols) * 100}% + 1px)`,
        width: `calc(${100 / cols}% - 3px)`,
      }}
      onPointerDown={(e) => onDrag(e, event, segment, 'move')}
    >
      <button
        type="button"
        className="cal-ev-open"
        onClick={(e) => onOpen(event, e.currentTarget)}
        title={series ? `${eventTitle(event, t)}（${t('calendar.seriesDragHint')}）` : eventTitle(event, t)}
      >
        <span className="cal-ev-title">
          <KindIcon kind={event.kind} done={event.done} />
          {eventTitle(event, t)}
        </span>
        <span className="cal-ev-time">{time}</span>
      </button>
      {(joinable || size !== 'short') && event.kind === 'event' && (
        <div className="cal-ev-actions">
          {joinable ? <JoinButton event={event} now={now} compact /> : <RespondButtons event={event} compact />}
        </div>
      )}
      {draggable && (
        <div
          className="cal-ev-resize"
          aria-hidden="true"
          title={t('calendar.resize')}
          onPointerDown={(e) => onDrag(e, event, segment, 'resize')}
        />
      )}
    </div>
  )
}
