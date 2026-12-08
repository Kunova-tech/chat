import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { ApiError } from '../api/client'
import {
  calendarEventKey,
  calendarKey,
  fetchCalendarEvent,
  useCalendarEvent,
  useCalendarEvents,
  useCalendarRanges,
  useSaveEvent,
  type CalendarEvent,
  type CalendarEventInput,
} from '../api/calendar'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useMediaQuery } from '../chat/useMediaQuery'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, PlusIcon } from '../ui/icons'
import { SelectMenu, type SelectOption } from '../ui/SelectMenu'
import { rectOf, type AnchorRect } from './anchor'
import { AgendaList } from './AgendaList'
import {
  addDays,
  agendaChunk,
  dateParam,
  movedLabel,
  parseDateParam,
  rangeTitle,
  startOfDay,
  stepDate,
  viewRange,
  type CalendarView,
} from './dates'
import { EventDetails } from './EventDetails'
import { EventDialog } from './EventDialog'
import { MiniMonth } from './MiniMonth'
import { MonthGrid } from './MonthGrid'
import { useCalendarPrefs } from './prefs'
import { QuickCreate } from './QuickCreate'
import { useNow } from './useNow'
import { WeekGrid } from './WeekGrid'
import '../styles/calendar.css'

interface NewEvent {
  kind: 'new'
  start?: Date
  end?: Date
  title?: string
  allDay?: boolean
}
type Editor = NewEvent | { kind: 'edit'; event: CalendarEvent }

/** 快速新建：点了格子或拖选之后，贴着那一段弹出的小窗 */
interface Quick {
  start: Date
  end: Date
  allDay: boolean
  anchor: AnchorRect
}

/** 拖动改时间之后的提示（可以撤销）停多久 */
const TOAST_MS = 8000
/** 窗口窄到这个宽度，左边的栏收起来，「新建事件」搬到顶部 */
const NARROW = '(max-width: 1000px)'

const VIEWS: CalendarView[] = ['day', 'week', 'month', 'agenda']
const VIEW_KEYS: Record<string, CalendarView> = { d: 'day', w: 'week', m: 'month', a: 'agenda' }

/**
 * 日历（/calendar）。电脑上是左边的小月历和开关、右边的日 / 周 / 月 / 日程视图，手机上是往后几周的日程列表。
 * 看哪一段、哪个事件的详情都放在地址里：?view=day&date=2026-12-08&event=<id>（提醒通知点开就是 ?event=）
 */
export function CalendarPage() {
  const { t, i18n } = useTranslation()
  const mobile = useMobileShell()
  const narrow = useMediaQuery(NARROW)
  const now = useNow()
  const [params, setParams] = useSearchParams()
  const viewParam = params.get('view')
  const view: CalendarView = VIEWS.includes(viewParam as CalendarView) ? (viewParam as CalendarView) : 'week'
  const dateText = params.get('date')
  const date = parseDateParam(dateText) ?? startOfDay(new Date(now))
  const eventId = params.get('event')
  const prefs = useCalendarPrefs()
  const [occurrence, setOccurrence] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<AnchorRect | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [quick, setQuick] = useState<Quick | null>(null)
  const [chunks, setChunks] = useState(1)
  const client = useQueryClient()
  const [editError, setEditError] = useState<unknown>(null)
  const [toast, setToast] = useState<{ message: string; undo: () => void } | null>(null)
  const save = useSaveEvent()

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
  const all = mobile ? agenda.events : (desktop.data ?? [])
  // 电脑上可以把已拒绝的事件藏起来（只是不画，点开详情、深链接照常找得到）
  const events = mobile || prefs.showDeclined ? all : all.filter((e) => e.myResponse !== 'declined')

  // 要看的那个事件：先在已经拉到的里面找（点的那一次，或者离现在最近的一次），找不到才按 id 查整个系列
  const listed = eventId ? all.filter((e) => e.eventId === eventId) : []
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

  // 拖动改时间后的提示停几秒就收起来
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [toast])

  const open = (e: CalendarEvent, from?: HTMLElement) => {
    setEditError(null)
    setQuick(null)
    setOccurrence(e.start)
    // 电脑上点出来的详情贴着被点的事件；手机整屏、深链接居中
    setAnchor(from && !mobile ? rectOf(from) : null)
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
    setAnchor(null)
    update({ event: null })
  }

  /** 拖动或拉长之后：先在已经拉到的数据里改了（界面马上动），再 PUT 整个事件；失败就重新拉并提示。成功后给一个「撤销」 */
  const reschedule = (e: CalendarEvent, start: Date, end: Date, undoing = false) => {
    const input: CalendarEventInput = {
      title: e.title,
      notes: e.notes || undefined,
      start: start.toISOString(),
      end: end.toISOString(),
      allDay: e.allDay,
      timeZone: e.timeZone,
      recurrence: e.recurrence,
      reminderMinutes: e.reminderMinutes,
      online: e.online,
      conversationId: e.conversation?.id ?? null,
      attendeeIds: e.attendees.map((a) => a.userId),
    }
    client.setQueriesData<CalendarEvent[]>({ queryKey: [...calendarKey, 'events'] }, (old) =>
      old?.map((x) => (x.eventId === e.eventId && x.start === e.start ? { ...x, start: input.start, end: input.end } : x)),
    )
    setEditError(null)
    save.mutate(
      { eventId: e.eventId, input },
      {
        onError: (err) => {
          void client.invalidateQueries({ queryKey: calendarKey })
          setEditError(err)
          setToast(null)
        },
      },
    )
    if (undoing) {
      setToast(null)
      return
    }
    const moved: CalendarEvent = { ...e, start: input.start, end: input.end }
    setToast({
      message: t('calendar.moved', { when: movedLabel(start, t, i18n.language) }),
      undo: () => reschedule(moved, new Date(e.start), new Date(e.end), true),
    })
  }

  const go = (next: Date) => update({ date: dateParam(next) })
  const setView = (next: CalendarView) => update({ view: next === 'week' ? null : next })
  const openDay = (day: Date) => update({ date: dateParam(day), view: 'day' })
  const newEvent = () => {
    setQuick(null)
    setEditor({ kind: 'new' })
  }

  // 键盘：T 今天，J / N 下一段，K / P 上一段，D W M A 换视图，C 新建。在输入框里、有弹窗时、按着 Ctrl / Alt / Meta 时不管
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  const onShortcut = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
    const target = e.target instanceof Element ? e.target : null
    if (target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="listbox"], .cal-quick')) return
    if (document.querySelector('dialog[open]')) return
    const key = e.key.toLowerCase()
    if (key === 't') go(new Date())
    else if (key === 'j' || key === 'n') go(stepDate(view, date, 1))
    else if (key === 'k' || key === 'p') go(stepDate(view, date, -1))
    else if (key === 'c') newEvent()
    else if (VIEW_KEYS[key]) setView(VIEW_KEYS[key])
    else return
    e.preventDefault()
  }
  useEffect(() => {
    keys.current = onShortcut
  })
  useEffect(() => {
    if (mobile) return
    const onKey = (e: KeyboardEvent) => keys.current(e)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [mobile])

  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(range.from, i)).filter(
    (d) => prefs.showWeekends || (d.getDay() !== 0 && d.getDay() !== 6),
  )
  const days = view === 'day' ? [range.from] : weekDays
  const viewOptions: SelectOption<CalendarView>[] = [
    { value: 'day', label: t('calendar.view.day'), hint: 'D' },
    { value: 'week', label: t('calendar.view.week'), hint: 'W' },
    { value: 'month', label: t('calendar.view.month'), hint: 'M' },
    { value: 'agenda', label: t('calendar.view.agenda'), hint: 'A' },
  ]
  const quickEvent = quick && (
    <QuickCreate
      key={quick.start.getTime()}
      start={quick.start}
      end={quick.end}
      allDay={quick.allDay}
      anchor={quick.anchor}
      onClose={() => setQuick(null)}
      onMore={(title) => {
        setQuick(null)
        setEditor({ kind: 'new', start: quick.start, end: quick.end, title, allDay: quick.allDay })
      }}
    />
  )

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
          <div className="cal-layout">
            {!narrow && (
              <aside className="cal-side" aria-label={t('calendar.sidebar')}>
                <button type="button" className="cal-new" onClick={newEvent} title={`${t('calendar.new')} (C)`}>
                  <PlusIcon width={18} height={18} />
                  {t('calendar.new')}
                </button>
                <MiniMonth date={date} view={view} now={now} onPick={go} />
                <div className="cal-prefs">
                  <label className="cal-check">
                    <input type="checkbox" checked={prefs.showWeekends} onChange={(e) => prefs.setShowWeekends(e.target.checked)} />
                    <span>{t('calendar.showWeekends')}</span>
                  </label>
                  <label className="cal-check">
                    <input type="checkbox" checked={prefs.showDeclined} onChange={(e) => prefs.setShowDeclined(e.target.checked)} />
                    <span>{t('calendar.showDeclined')}</span>
                  </label>
                </div>
              </aside>
            )}
            <div className="cal-main">
              <header className="cal-head">
                <Button variant="quiet" title={`${t('calendar.today')} (T)`} onClick={() => go(new Date())}>
                  {t('calendar.today')}
                </Button>
                <div className="cal-step">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('calendar.previous')}
                    title={`${t('calendar.previous')} (K)`}
                    onClick={() => go(stepDate(view, date, -1))}
                  >
                    <ChevronLeftIcon />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={t('calendar.next')}
                    title={`${t('calendar.next')} (J)`}
                    onClick={() => go(stepDate(view, date, 1))}
                  >
                    <ChevronRightIcon />
                  </button>
                </div>
                <h2 className="cal-range">{rangeTitle(view, date, i18n.language)}</h2>
                <SelectMenu className="cal-view-select" value={view} options={viewOptions} label={t('calendar.view.label')} onChange={setView} />
                {narrow && (
                  <Button onClick={newEvent}>
                    <PlusIcon width={16} height={16} />
                    {t('calendar.new')}
                  </Button>
                )}
              </header>
              <ErrorNotice error={desktop.error} />
              {view === 'month' ? (
                <MonthGrid
                  date={date}
                  events={events}
                  now={now}
                  showWeekends={prefs.showWeekends}
                  onOpen={open}
                  onOpenDay={openDay}
                  onCreate={(day, rect) => {
                    setQuick({ start: day, end: addDays(day, 1), allDay: true, anchor: rect })
                  }}
                />
              ) : view === 'agenda' ? (
                <div className="cal-agenda-scroll">
                  {!desktop.isPending && events.length === 0 && <p className="cal-status">{t('calendar.emptyAgenda')}</p>}
                  <AgendaList events={events} from={range.from} now={now} onOpen={open} />
                </div>
              ) : (
                <WeekGrid
                  days={days}
                  events={events}
                  now={now}
                  ghost={quick && !quick.allDay ? { start: quick.start, end: quick.end } : null}
                  onCreate={(start, end, rect) => setQuick({ start, end, allDay: false, anchor: rect })}
                  onOpen={open}
                  onOpenDay={openDay}
                  onReschedule={reschedule}
                />
              )}
            </div>
          </div>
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
      {quickEvent}
      {toast && (
        <div className="cal-toast" role="status">
          <span>{toast.message}</span>
          <button type="button" onClick={toast.undo}>
            {t('calendar.undo')}
          </button>
        </div>
      )}
      {current && !editor && <EventDetails event={current} anchor={anchor} onClose={closeDetails} onEdit={() => void edit(current.eventId)} />}
      {editor?.kind === 'new' && (
        <EventDialog
          initialStart={editor.start}
          initialEnd={editor.end}
          initialTitle={editor.title}
          initialAllDay={editor.allDay}
          onClose={() => setEditor(null)}
        />
      )}
      {editor?.kind === 'edit' && <EventDialog event={editor.event} onClose={() => setEditor(null)} />}
    </div>
  )
}
