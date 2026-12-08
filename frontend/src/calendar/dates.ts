// 日历用的日期小工具。一律按浏览器所在的时区算（周一是一周的第一天）
import type { TFunction } from 'i18next'
import type { CalendarEvent, Recurrence } from '../api/calendar'

export type CalendarView = 'day' | 'week'

/** 周视图里一小时的高度（像素） */
export const HOUR_PX = 48
/** 开始时先滚到几点 */
export const FIRST_HOUR = 8
/** 点空白处新建时，时间对齐到几分钟 */
export const SLOT_MINUTES = 30
/** 提前多少分钟出现「加入」 */
export const JOIN_EARLY_MINUTES = 5

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/** 加几天，钟点不变（跨夏令时也一样） */
export const addDays = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds())

/** 这一周的周一 0 点 */
export function startOfWeek(d: Date) {
  const day = startOfDay(d)
  return addDays(day, -((day.getDay() + 6) % 7))
}

export const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

const pad = (n: number) => String(n).padStart(2, '0')

/** 地址里用的日期：2026-12-08 */
export const dateParam = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** 读地址里的日期；格式不对或不存在的日子（2026-02-30）返回 null */
export function parseDateParam(value: string | null): Date | null {
  const m = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return dateParam(d) === value ? d : null
}

export const timeInput = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`

/** 把输入框里的日期（2026-12-08）和钟点（09:30）合成一个时刻；不合法返回 null */
export function fromInputs(date: string, time: string): Date | null {
  const day = parseDateParam(date)
  const m = /^(\d{2}):(\d{2})$/.exec(time)
  if (!day || !m) return null
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour > 23 || minute > 59) return null
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute)
}

/** 当前看的这一段：日视图是一天，周视图是周一到周日。to 不含 */
export function viewRange(view: CalendarView, date: Date): { from: Date; to: Date } {
  if (view === 'day') {
    const from = startOfDay(date)
    return { from, to: addDays(from, 1) }
  }
  const from = startOfWeek(date)
  return { from, to: addDays(from, 7) }
}

/** ‹ › 一次走多远：日视图一天，周视图一周 */
export const stepDate = (view: CalendarView, date: Date, direction: 1 | -1) => addDays(date, direction * (view === 'day' ? 1 : 7))

/** 顶部显示的日期范围：2026年12月7日 – 13日（跨月、跨年时两头都写全） */
export function rangeTitle(view: CalendarView, date: Date, lang: string) {
  const { from, to } = viewRange(view, date)
  const last = addDays(to, -1)
  if (lang === 'en') {
    const md = (x: Date) => new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(x)
    if (view === 'day') return `${md(from)}, ${from.getFullYear()}`
    if (from.getFullYear() !== last.getFullYear()) return `${md(from)}, ${from.getFullYear()} – ${md(last)}, ${last.getFullYear()}`
    return `${md(from)} – ${from.getMonth() === last.getMonth() ? last.getDate() : md(last)}, ${last.getFullYear()}`
  }
  const full = (x: Date) => `${x.getFullYear()}年${x.getMonth() + 1}月${x.getDate()}日`
  if (view === 'day') return full(from)
  if (from.getFullYear() !== last.getFullYear()) return `${full(from)} – ${full(last)}`
  if (from.getMonth() !== last.getMonth()) return `${full(from)} – ${last.getMonth() + 1}月${last.getDate()}日`
  return `${full(from)} – ${last.getDate()}日`
}

const locale = (lang: string) => (lang === 'en' ? 'en' : 'zh-CN')

/** 09:30 这样的钟点（24 小时制） */
export const formatTime = (d: Date, lang: string) =>
  new Intl.DateTimeFormat(locale(lang), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d)

/** 9:00 – 9:30；跨天的带上日期；全天事件由调用的地方写「全天」 */
export function formatTimeRange(event: Pick<CalendarEvent, 'start' | 'end'>, lang: string) {
  const s = new Date(event.start)
  const e = new Date(event.end)
  if (sameDay(s, e) || (e.getHours() === 0 && e.getMinutes() === 0 && sameDay(s, addDays(e, -1)))) {
    return `${formatTime(s, lang)} – ${formatTime(e, lang)}`
  }
  const fmt = new Intl.DateTimeFormat(locale(lang), { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return `${fmt.format(s)} – ${fmt.format(e)}`
}

/** 几天的日期：全天事件的最后一天是 end 的前一天 */
export const lastDayOf = (event: Pick<CalendarEvent, 'end'>) => addDays(new Date(event.end), -1)

/** 某一天里的一段时间（分钟，0–1440） */
export interface DaySegment {
  event: CalendarEvent
  startMin: number
  endMin: number
}

/** 这一天里的事件：全天的一组，有钟点的一组（跨天的按这一天截出来） */
export function eventsOnDay(day: Date, events: CalendarEvent[]): { allDay: CalendarEvent[]; timed: DaySegment[] } {
  const dayStart = startOfDay(day)
  const dayEnd = addDays(dayStart, 1)
  const allDay: CalendarEvent[] = []
  const timed: DaySegment[] = []
  for (const event of events) {
    const s = new Date(event.start)
    const e = new Date(event.end)
    if (!(s < dayEnd && e > dayStart)) continue
    if (event.allDay) {
      allDay.push(event)
      continue
    }
    const startMin = s >= dayStart ? s.getHours() * 60 + s.getMinutes() : 0
    const endMin = e < dayEnd ? e.getHours() * 60 + e.getMinutes() : 24 * 60
    timed.push({ event, startMin, endMin })
  }
  return { allDay, timed }
}

export interface Placed<T> {
  item: T
  /** 第几列（从 0 起） */
  col: number
  /** 和它连在一起重叠的那一组一共几列 */
  cols: number
}

/** 太短的事件至少占这么多分钟（显示和排列都按这个算，不然几个短事件会叠在一起） */
const MIN_VISIBLE_MINUTES = 30

/** 重叠的事件并排：连在一起重叠的一组共用同样的列数，每个放进最左边放得下的一列 */
export function layoutOverlaps<T extends { startMin: number; endMin: number }>(items: T[]): Placed<T>[] {
  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
  const result: Placed<T>[] = []
  let cluster: Placed<T>[] = []
  let columnEnds: number[] = []
  let clusterEnd = -1
  const flush = () => {
    for (const p of cluster) p.cols = columnEnds.length
    result.push(...cluster)
    cluster = []
    columnEnds = []
  }
  for (const item of sorted) {
    const end = Math.max(item.endMin, item.startMin + MIN_VISIBLE_MINUTES)
    if (cluster.length > 0 && item.startMin >= clusterEnd) flush()
    let col = columnEnds.findIndex((columnEnd) => columnEnd <= item.startMin)
    if (col < 0) col = columnEnds.length
    columnEnds[col] = end
    clusterEnd = cluster.length === 0 ? end : Math.max(clusterEnd, end)
    cluster.push({ item, col, cols: 1 })
  }
  flush()
  return result
}

/** 在一天的格子里点了纵向 y 像素：对齐到半小时，返回当天的第几分钟 */
export function minutesAtOffset(y: number) {
  const slot = Math.floor((y / HOUR_PX) * (60 / SLOT_MINUTES)) * SLOT_MINUTES
  return Math.min(24 * 60 - SLOT_MINUTES, Math.max(0, slot))
}

export const RECURRENCES: Recurrence[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly']
export const REMINDERS: (number | null)[] = [null, 0, 5, 15, 30, 60, 1440]
export const DEFAULT_REMINDER = 15

/** 重复规则的文字：每周写成「每周二」，每月写成「每月 8 日」，都按事件开始那天算 */
export function recurrenceLabel(recurrence: Recurrence, start: Date, t: TFunction) {
  if (recurrence === 'weekly') return t('calendar.rec.weeklyOn', { day: t(`calendar.weekdays.${start.getDay()}`) })
  if (recurrence === 'monthly') return t('calendar.rec.monthlyOn', { day: start.getDate() })
  return t(`calendar.rec.${recurrence}`)
}

export function reminderLabel(minutes: number | null, t: TFunction) {
  return t(`calendar.reminder.${minutes === null ? 'none' : minutes}`)
}

/** 详情里能不能「加入」线上会议：只要还没结束，开始前多早都可以（像 Teams） */
export function canJoinBeforeEnd(event: Pick<CalendarEvent, 'online' | 'conversation' | 'end'>, now: number) {
  return Boolean(event.online && event.conversation) && now < new Date(event.end).getTime()
}

/** 日历格子和手机列表里能不能「加入」线上会议：开始前 5 分钟到结束，免得格子上到处是按钮 */
export function canJoin(event: Pick<CalendarEvent, 'online' | 'conversation' | 'start' | 'end'>, now: number) {
  if (!event.online || !event.conversation) return false
  return now >= new Date(event.start).getTime() - JOIN_EARLY_MINUTES * 60_000 && now < new Date(event.end).getTime()
}

/** 手机列表里每天的小标题：今天、明天，再往后是「12月10日 周四」 */
export function dayHeading(day: Date, now: Date, t: TFunction, lang: string) {
  const diff = Math.round((startOfDay(day).getTime() - startOfDay(now).getTime()) / 86_400_000)
  if (diff === 0) return t('calendar.today')
  if (diff === 1) return t('calendar.tomorrow')
  const weekday = t(`calendar.weekdays.${day.getDay()}`)
  if (lang === 'en') {
    return `${weekday}, ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(day)}`
  }
  return `${day.getMonth() + 1}月${day.getDate()}日 ${weekday}`
}

/** 事件有没有别人（没有被邀请的人、也没挂在会话上）：自己的提醒，用灰色 */
export const isPersonal = (e: Pick<CalendarEvent, 'attendees' | 'conversation'>) => e.attendees.length === 0 && e.conversation === null

/** 事件在界面上的样子：personal 灰，declined 淡，pending 虚线，其余实心 */
export function eventTone(e: CalendarEvent): 'personal' | 'declined' | 'pending' | 'solid' {
  if (e.myResponse === 'declined') return 'declined'
  if (e.myResponse === 'pending') return 'pending'
  return isPersonal(e) ? 'personal' : 'solid'
}

/** 手机列表一段多长（天）。每段是一次请求，不超过服务器的 62 天 */
export const AGENDA_CHUNK_DAYS = 28

/** 第 n 段的起止（从 from 起，每段 28 天） */
export const agendaChunk = (from: Date, n: number) => ({ from: addDays(from, n * AGENDA_CHUNK_DAYS), to: addDays(from, (n + 1) * AGENDA_CHUNK_DAYS) })
