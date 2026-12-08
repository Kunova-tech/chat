import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { ApiError } from '../api/client'
import {
  calendarEventKey,
  fetchCalendarEvent,
  useCalendarEvent,
  useCalendarEvents,
  useCalendarRanges,
  type CalendarEvent,
} from '../api/calendar'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, PlusIcon } from '../ui/icons'
import { AgendaList } from './AgendaList'
import {
  addDays,
  agendaChunk,
  dateParam,
  parseDateParam,
  rangeTitle,
  startOfDay,
  stepDate,
  viewRange,
  type CalendarView,
} from './dates'
import { EventDetails } from './EventDetails'
import { EventDialog } from './EventDialog'
import { useNow } from './useNow'
import { WeekGrid } from './WeekGrid'
import '../styles/calendar.css'

type Editor = { kind: 'new'; start?: Date } | { kind: 'edit'; event: CalendarEvent }

/**
 * 日历（/calendar）。电脑上是周视图和日视图，手机上是往后几周的日程列表。
 * 看哪一段、哪个事件的详情都放在地址里：?view=day&date=2026-12-08&event=<id>（提醒通知点开就是 ?event=）
 */
export function CalendarPage() {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const view: CalendarView = params.get('view') === 'day' ? 'day' : 'week'
  const dateText = params.get('date')
  const date = parseDateParam(dateText) ?? startOfDay(new Date(now))
  const eventId = params.get('event')
  const [occurrence, setOccurrence] = useState<string | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [chunks, setChunks] = useState(1)
  const client = useQueryClient()
  const [editError, setEditError] = useState<unknown>(null)

  const update = (change: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [key, value] of Object.entries(change)) {
          if (value === null) next.delete(key)
          else next.set(key, value)
        }
        return next
      },
      { replace: true },
    )

  // 电脑：当前这一段；手机：从今天起往后，每段 4 周，「更早」之外的往后加载
  const range = viewRange(view, date)
  const desktop = useCalendarEvents(range.from.toISOString(), range.to.toISOString(), !mobile)
  const agendaFrom = startOfDay(new Date(now))
  // 只在换了一天或加载了更多时重算（now 每 30 秒变一次，但日期不变）
  const todayKey = dateParam(agendaFrom)
  const agendaRanges = useMemo(() => {
    const from = parseDateParam(todayKey) ?? new Date(0)
    return Array.from({ length: chunks }, (_, n) => agendaChunk(from, n)).map((r) => ({ from: r.from.toISOString(), to: r.to.toISOString() }))
  }, [todayKey, chunks])
  const agenda = useCalendarRanges(mobile ? agendaRanges : [])
  const events = mobile ? agenda.events : (desktop.data ?? [])

  // 要看的那个事件：先在已经拉到的里面找（点的那一次，或者离现在最近的一次），找不到才按 id 查整个系列
  const listed = eventId ? events.filter((e) => e.eventId === eventId) : []
  const picked = (occurrence && listed.find((e) => e.start === occurrence)) || listed.find((e) => new Date(e.end).getTime() > now) || listed.at(-1)
  const series = useCalendarEvent(eventId, !picked)
  const current = picked ?? series.data

  // 这个事件不存在（被取消了、看不到）：不弹详情，提示一下，点 × 去掉地址里的 event
  const missing = series.error instanceof ApiError && series.error.status === 404
  // 提醒通知点开（没带日期）的一次性事件：切到它所在的那天
  useEffect(() => {
    if (current && current.recurrence === 'none' && !params.has('date')) update({ date: dateParam(new Date(current.start)) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.eventId])

  const open = (e: CalendarEvent) => {
    setEditError(null)
    setOccurrence(e.start)
    update({ event: e.eventId })
  }
  // 修改要用整个系列（开始和结束是第一次），不是点开的那一次：先按 id 查最新的，查到了再打开表单
  const edit = async (id: string) => {
    setEditError(null)
    try {
      const series = await client.fetchQuery({ queryKey: calendarEventKey(id), queryFn: () => fetchCalendarEvent(id), staleTime: 0 })
      setEditor({ kind: 'edit', event: series })
    } catch (e) {
      setEditError(e)
    }
  }
  const closeDetails = () => {
    setOccurrence(null)
    update({ event: null })
  }

  const days = view === 'day' ? [range.from] : Array.from({ length: 7 }, (_, i) => addDays(range.from, i))
  const go = (next: Date) => update({ date: dateParam(next) })

  return (
    <div className={`cal${mobile ? ' cal-mobile' : ''}`}>
      {mobile ? (
        <>
          {agenda.isPending && <p className="cal-status">{t('common.loading')}</p>}
          <ErrorNotice error={agenda.error} />
          {!agenda.isPending && agenda.events.length === 0 && <p className="cal-status">{t('calendar.emptyAgenda')}</p>}
          <AgendaList events={agenda.events} from={agendaFrom} now={now} onOpen={open} />
          <div className="cal-more">
            <Button variant="quiet" onClick={() => setChunks((n) => n + 1)}>
              {t('calendar.loadMore')}
            </Button>
          </div>
          <button type="button" className="cal-fab" aria-label={t('calendar.new')} onClick={() => setEditor({ kind: 'new' })}>
            <PlusIcon width={24} height={24} />
          </button>
        </>
      ) : (
        <>
          <h1 className="visually-hidden">{t('calendar.title')}</h1>
          <header className="cal-head">
            <Button variant="quiet" onClick={() => go(new Date())}>
              {t('calendar.today')}
            </Button>
            <div className="cal-step">
              <button type="button" className="icon-button" aria-label={t('calendar.previous')} onClick={() => go(stepDate(view, date, -1))}>
                <ChevronLeftIcon />
              </button>
              <button type="button" className="icon-button" aria-label={t('calendar.next')} onClick={() => go(stepDate(view, date, 1))}>
                <ChevronRightIcon />
              </button>
            </div>
            <h2 className="cal-range">{rangeTitle(view, date, i18n.language)}</h2>
            <div className="cal-toggle" role="group" aria-label={t('calendar.view.label')}>
              {(['day', 'week'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`cal-toggle-btn${view === v ? ' is-on' : ''}`}
                  aria-pressed={view === v}
                  onClick={() => update({ view: v === 'week' ? null : v })}
                >
                  {t(`calendar.view.${v}`)}
                </button>
              ))}
            </div>
            <Button onClick={() => setEditor({ kind: 'new' })}>
              <PlusIcon width={16} height={16} />
              {t('calendar.new')}
            </Button>
          </header>
          <ErrorNotice error={desktop.error} />
          <WeekGrid days={days} events={events} now={now} onCreate={(start) => setEditor({ kind: 'new', start })} onOpen={open} />
        </>
      )}

      {missing && (
        <p className="cal-status cal-missing" role="status">
          {t('calendar.missing')}
          <button type="button" className="icon-button icon-button-small" aria-label={t('common.close')} onClick={closeDetails}>
            <CloseIcon width={14} height={14} />
          </button>
        </p>
      )}
      <ErrorNotice error={editError} />
      {current && !editor && <EventDetails event={current} onClose={closeDetails} onEdit={() => void edit(current.eventId)} />}
      {editor?.kind === 'new' && <EventDialog initialStart={editor.start} onClose={() => setEditor(null)} />}
      {editor?.kind === 'edit' && <EventDialog event={editor.event} onClose={() => setEditor(null)} />}
    </div>
  )
}
