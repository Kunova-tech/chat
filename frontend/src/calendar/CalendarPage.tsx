import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  useCalendarSettings,
  useSaveEvent,
  type CalendarEvent,
  type CalendarEventInput,
  type EventKind,
} from '../api/calendar'
import { useMobileShell } from '../app/mobile/useMobileShell'
import { useMediaQuery } from '../chat/useMediaQuery'
import { Button } from '../ui/Button'
import { ErrorNotice } from '../ui/ErrorNotice'
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, PlusIcon } from '../ui/icons'
import { SelectMenu, type SelectOption } from '../ui/SelectMenu'
import { rectOf, type AnchorRect } from './anchor'
import { WeekStrip } from './WeekStrip'
import { AgendaList } from './AgendaList'
import {
  addDays,
  agendaChunk,
  dateParam,
  defaultStart,
  monthHeading,
  movedLabel,
  parseDateParam,
  rangeTitle,
  isoWeek,
  startOfDay,
  stepDate,
  viewRange,
  type CalendarView,
} from './dates'
import { EventDetails } from './EventDetails'
import { EventDialog } from './EventDialog'
import { CreateFab, CreateKindMenu } from './CreateMenu'
import { MiniMonth } from './MiniMonth'
import { TodaySide } from './TodaySide'
import { MonthGrid } from './MonthGrid'
import { useCalendarPrefs } from './prefs'
import { QuickCreate } from './QuickCreate'
import { useNow } from './useNow'
import { WeekGrid } from './WeekGrid'
import { useSwipe } from './useSwipe'
import { MonthPills } from './MonthPills'
import '../styles/calendar.css'
import { ListEmpty } from '../ui/ListEmpty'

interface NewEvent {
  kind: 'new'
  start?: Date
  end?: Date
  title?: string
  allDay?: boolean
  /** 「+」菜单里选的种类，不给是事件 */
  eventKind?: EventKind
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
/** 手机上的三种看法（像 Teams、谷歌日历）：日程列表、一天的格子、三天的格子。地址里 ?view=day / ?view=3day，日程不写 */
/** 手机日程往前、往后各最多拉几段（一段 4 周） */
const MAX_CHUNKS = 6

type MobileView = 'agenda' | 'day' | '3day' | 'week' | 'month'
const MOBILE_VIEWS: MobileView[] = ['agenda', 'day', '3day', 'week']

/** 列表里眼前最上面的那一行（日子或空的一周）：往上加载更早的时候记住它，加载完把它放回原处 */
function rowAtTop(body: HTMLElement) {
  const top = body.getBoundingClientRect().top
  const row = [...body.querySelectorAll<HTMLElement>('[data-day]')].find((el) => el.getBoundingClientRect().bottom > top)
  return row ? { day: Number(row.dataset.day), top: row.getBoundingClientRect().top - top } : null
}

/** 同一个事件的同一次可能在相邻两段里都拉到（跨段的事件），按 id 和开始时间去掉重复的 */
function uniqueEvents(list: CalendarEvent[]) {
  const seen = new Set<string>()
  return list.filter((e) => {
    const key = `${e.eventId}${e.start}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
const VIEW_KEYS: Record<string, CalendarView> = { d: 'day', w: 'week', m: 'month', a: 'agenda' }

/**
 * 日历（/calendar）。电脑上是左边的小月历和开关、右边的日 / 周 / 月 / 日程视图；
 * 手机上顶部是月份（点开小月历）、「今天」、视图切换和一周日期条，下面是日程列表或一天 / 三天的格子。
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
  // 手机日程列表往前、往后多拉了几段（每段 4 周）；换了日期就从那天重新开始
  const [loaded, setLoaded] = useState({ key: '', before: 1, after: 1 })
  const [monthOpen, setMonthOpen] = useState(false)
  const agendaBody = useRef<HTMLDivElement>(null)
  const topSentinel = useRef<HTMLDivElement>(null)
  const bottomSentinel = useRef<HTMLDivElement>(null)
  // 往上加载时眼前最上面的那一行（data-day）和它离列表顶的距离
  const keepRow = useRef<{ day: number; top: number } | null>(null)
  // 日程已经把选中的那天放到顶上了（记的是 agendaKey）；放好之前不往上加载
  const positioned = useRef('')
  const client = useQueryClient()
  const [editError, setEditError] = useState<unknown>(null)
  const [toast, setToast] = useState<{ message: string; undo: () => void } | null>(null)
  const save = useSaveEvent()
  const workStart = useCalendarSettings().data?.workStart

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

  // 手机上没写视图就是月视图（像谷歌日历的手机版）；日程上面有一条一周日期
  const mobileView: MobileView = MOBILE_VIEWS.find((v) => v === viewParam) ?? 'month'
  const span = mobileView === '3day' ? 3 : mobileView === 'week' ? 7 : 1

  // 电脑：当前这一段；手机的日 / 3 天：从选中那天起一天或三天；周、月和电脑一样
  const range =
    !mobile || mobileView === 'week' || mobileView === 'month'
      ? viewRange(mobile ? (mobileView as CalendarView) : view, date)
      : { from: startOfDay(date), to: addDays(startOfDay(date), span) }
  const ranged = useCalendarEvents(range.from.toISOString(), range.to.toISOString(), !mobile || mobileView !== 'agenda')
  // 手机的日程：从选中那天（默认今天）起往后一段 4 周，往上、往下滑到头各接着拉一段。
  // 每段的起止按日期算（没选日期时 date 跟着 now 每 30 秒新建一次，但日期不变，查询的 key 也不变）
  const agendaKey = dateParam(date)
  const { before, after } = loaded.key === agendaKey ? loaded : { before: 1, after: 1 }
  const loadMore = (side: 'before' | 'after') =>
    setLoaded({ key: agendaKey, before: before + (side === 'before' ? 1 : 0), after: after + (side === 'after' ? 1 : 0) })
  const agendaRanges = Array.from({ length: before + after }, (_, i) => agendaChunk(startOfDay(date), i - before)).map((r) => ({
    from: r.from.toISOString(),
    to: r.to.toISOString(),
  }))
  const agenda = useCalendarRanges(mobile && mobileView === 'agenda' ? agendaRanges : [])
  const agendaFrom = agendaChunk(startOfDay(date), -before).from
  const agendaTo = agendaChunk(startOfDay(date), after - 1).to
  const shown = mobile && mobileView === 'agenda' ? uniqueEvents(agenda.events) : (ranged.data ?? [])
  const all = shown
  // 电脑上可以把已拒绝的事件藏起来（只是不画，点开详情、深链接照常找得到）
  const events = mobile || prefs.showDeclined ? shown : shown.filter((e) => e.myResponse !== 'declined')

  // 手机日程打开、换了日子：前面 4 周也拉好了，把选中的那天放到最上面（往上滑能看到更早的，像谷歌日历）
  useLayoutEffect(() => {
    const body = agendaBody.current
    if (!body || positioned.current === agendaKey || agenda.isPending) return
    keepRow.current = null
    const row = body.querySelector<HTMLElement>(`[data-day="${startOfDay(date).getTime()}"]`)
    if (!row) return
    // 放在粘在顶上的月份标题下面，不被它盖住
    const offset = () => row.getBoundingClientRect().top - body.getBoundingClientRect().top - (body.querySelector('.cal-agenda-month')?.getBoundingClientRect().height ?? 0)
    body.scrollTop += offset()
    // 后面内容不够一屏时放不到顶：等下面接着拉到更多再放（后面拉满了还不够，就停在这里）
    if (Math.abs(offset()) < 2 || after >= MAX_CHUNKS) positioned.current = agendaKey
  })

  // 往上加载更早的：上面插进来几周，眼前最上面那一行要停在原处（不跟着被推下去）。
  // 自己算，不靠浏览器的滚动锚定（iPhone 的 Safari 没有），所以 .cal-m-body 关掉了 overflow-anchor
  useLayoutEffect(() => {
    const body = agendaBody.current
    const keep = keepRow.current
    if (!body || !keep) return
    // 空的一周那一行，前面插进来几周后会从周一开始（11月11日 – 15日 变成 11月9日 – 15日）：找开始得不晚于它的最后一行
    const row = [...body.querySelectorAll<HTMLElement>('[data-day]')].filter((el) => Number(el.dataset.day) <= keep.day).at(-1)
    if (row) body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top - keep.top
    if (!agenda.isPending) keepRow.current = null
  })

  // 滑到列表头尾附近（或者内容还不满一屏）：接着拉前面 / 后面 4 周。一次只拉一段，拉完重新看一遍；出错了就停，不一直重试
  const agendaPending = agenda.isPending
  const agendaFailed = agenda.error !== null
  useEffect(() => {
    const body = agendaBody.current
    if (!mobile || mobileView !== 'agenda' || !body || agendaPending || agendaFailed) return
    // 没什么事件时列表一直不满一屏，会一直拉：前后各最多拉半年
    if (before >= MAX_CHUNKS && after >= MAX_CHUNKS) return
    if (typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries.find((e) => e.isIntersecting)
        if (!hit) return
        observer.disconnect()
        if (hit.target === topSentinel.current) {
          keepRow.current = rowAtTop(body)
          loadMore('before')
        } else {
          loadMore('after')
        }
      },
      // 往下提前一屏拉；往上要真的滑到顶才拉（不然一打开就一路往前拉）
      { root: body, rootMargin: '0px 0px 100% 0px' },
    )
    // 后面的先拉（更常看），所以先看底下那个；拉满了的那一头不再看
    if (bottomSentinel.current && after < MAX_CHUNKS) observer.observe(bottomSentinel.current)
    if (topSentinel.current && before < MAX_CHUNKS && positioned.current === agendaKey) observer.observe(topSentinel.current)
    return () => observer.disconnect()
    // loadMore 每次渲染都是新的，跟着 before / after 变就够了
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobile, mobileView, agendaPending, agendaFailed, agendaKey, before, after])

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
  const setMobileView = (next: MobileView) => update({ view: next === 'month' ? null : next })
  // 手机的格子左右滑：日、3 天按天走，周、月走一周、一个月
  const gridSwipe = useSwipe((direction) =>
    go(mobileView === 'week' || mobileView === 'month' ? stepDate(mobileView, date, direction) : addDays(date, direction * span)),
  )
  // 「新建事件」「+」和 C 键：在正在看的那天新建（今天是下一个半点，别的日子是上班时间）
  const newEvent = (eventKind: EventKind = 'event') => {
    setQuick(null)
    setEditor({ kind: 'new', eventKind, start: defaultStart(date, new Date(), workStart) })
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
          <div className="cal-m-top">
            <div className="cal-m-bar">
              <button
                type="button"
                className="cal-m-month"
                aria-expanded={monthOpen}
                aria-label={t('calendar.pickDate', { month: monthHeading(date, i18n.language) })}
                onClick={() => setMonthOpen((v) => !v)}
              >
                {monthHeading(date, i18n.language)}
                <ChevronDownIcon width={16} height={16} aria-hidden="true" />
              </button>
              <Button variant="quiet" size="small" className="cal-m-today" onClick={() => go(new Date())}>
                {t('calendar.today')}
              </Button>
              <SelectMenu
                className="cal-view-select"
                value={mobileView}
                label={t('calendar.view.label')}
                options={[
                  { value: 'agenda', label: t('calendar.view.agenda') },
                  { value: 'day', label: t('calendar.view.day') },
                  { value: '3day', label: t('calendar.view.threeDays') },
                  { value: 'week', label: t('calendar.view.week') },
                  { value: 'month', label: t('calendar.view.month') },
                ]}
                onChange={setMobileView}
              />
            </div>
            {/* 点「12月 ▾」：月视图里展开一排月份（像谷歌日历），别的视图展开小月历挑一天 */}
            {monthOpen && mobileView === 'month' && (
              <MonthPills
                date={date}
                onPick={(d) => {
                  go(d)
                  setMonthOpen(false)
                }}
              />
            )}
            {monthOpen && mobileView !== 'month' && (
              <MiniMonth
                date={date}
                view="day"
                now={now}
                onPick={(d) => {
                  go(d)
                  setMonthOpen(false)
                }}
              />
            )}
          </div>
          {mobileView === 'agenda' && <WeekStrip date={date} now={now} events={events} onPick={go} />}
          {mobileView === 'agenda' ? (
            <div className="cal-m-body" ref={agendaBody}>
              {/* 上下两头看不见的标记：滑到附近就接着拉前面 / 后面 4 周（像谷歌日历，没有按钮） */}
              <div ref={topSentinel} className="cal-sentinel" aria-hidden="true" />
              <ErrorNotice error={agenda.error} />
              <AgendaList
                events={events}
                from={agendaFrom}
                now={now}
                onOpen={open}
                keepDays={[new Date(now), date].filter((d) => d >= agendaFrom && d < agendaTo)}
              />
              {agenda.isPending && <p className="cal-status">{t('common.loading')}</p>}
              <div ref={bottomSentinel} className="cal-sentinel" aria-hidden="true" />
            </div>
          ) : mobileView === 'month' ? (
            <div className="cal-m-grid cal-m-month-grid" {...gridSwipe}>
              <ErrorNotice error={ranged.error} />
              <MonthGrid
                date={date}
                events={events}
                now={now}
                showWeekends
                compact
                onOpen={open}
                onOpenDay={openDay}
                // 手机月视图点某天：那天默认的时间开始、半小时的事件（电脑上点月格子还是全天的快速新建）
                onCreate={(day) => setEditor({ kind: 'new', start: defaultStart(day, new Date(), workStart) })}
              />
            </div>
          ) : (
            <div className={`cal-m-grid ${span === 1 ? 'is-one' : span === 3 ? 'is-three' : 'is-seven'}`} {...gridSwipe}>
              <ErrorNotice error={ranged.error} />
              <WeekGrid
                days={Array.from({ length: span }, (_, i) => addDays(span === 7 ? range.from : startOfDay(date), i))}
                events={events}
                now={now}
                ghost={null}
                tapOnly
                onCreate={(start, end) => setEditor({ kind: 'new', start, end })}
                onOpen={open}
                onOpenDay={openDay}
                onReschedule={reschedule}
              />
            </div>
          )}
          <CreateFab onCreate={newEvent} />
        </>
      ) : (
        <>
          <h1 className="visually-hidden">{t('calendar.title')}</h1>
          <div className="cal-layout">
            {!narrow && (
              <aside className="cal-side" aria-label={t('calendar.sidebar')}>
                {/* 不画「日历」大标题（h1 在上面藏着），「新建事件」和右边日历卡片的顶边对齐 */}
                <div className="cal-new-group">
                  <button type="button" className="cal-new" onClick={() => newEvent()} title={`${t('calendar.new')} (C)`}>
                    <PlusIcon width={18} height={18} />
                    {t('calendar.new')}
                  </button>
                  <CreateKindMenu onCreate={newEvent} />
                </div>
                <MiniMonth date={date} view={view} now={now} onPick={go} />
                <TodaySide
                  now={now}
                  shown={{ from: range.from, to: range.to, events: ranged.data ?? [], ready: ranged.isSuccess }}
                  onOpen={open}
                />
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
                {/* 草图：左边「2026年12月 第 50 周」、今天、上一段 / 下一段，右边 日 / 周 / 月 / 日程 */}
                <h2 className="cal-range">{rangeTitle(view, date, i18n.language)}</h2>
                {(view === 'week' || view === 'day') && (
                  <span className="cal-week-no">{t('calendar.weekNumber', { n: isoWeek(date) })}</span>
                )}
                <Button
                  variant="quiet"
                  size="small"
                  className="cal-today-btn"
                  title={`${t('calendar.today')} (T)`}
                  onClick={() => go(new Date())}
                >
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
                <div className="segmented cal-view-seg" role="radiogroup" aria-label={t('calendar.view.label')}>
                  {viewOptions.map((o) => (
                    <label key={o.value} title={`${o.label} (${o.hint})`}>
                      <input type="radio" name="cal-view" checked={view === o.value} onChange={() => setView(o.value)} />
                      {o.label}
                    </label>
                  ))}
                </div>
                {narrow && (
                  <span className="cal-new-group is-small">
                    <Button onClick={() => newEvent()}>
                      <PlusIcon width={16} height={16} />
                      {t('calendar.new')}
                    </Button>
                    <CreateKindMenu onCreate={newEvent} />
                  </span>
                )}
              </header>
              <ErrorNotice error={ranged.error} />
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
                  {!ranged.isPending && events.length === 0 && <ListEmpty icon={<CalendarIcon />}>{t('calendar.emptyAgenda')}</ListEmpty>}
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
          kind={editor.eventKind}
          onClose={() => setEditor(null)}
        />
      )}
      {editor?.kind === 'edit' && <EventDialog event={editor.event} onClose={() => setEditor(null)} />}
    </div>
  )
}
