// 日历用的日期小工具。一律按浏览器所在的时区算（周一是一周的第一天）
import type { TFunction } from 'i18next'
import type { CalendarEvent, Recurrence } from '../api/calendar'

export type CalendarView = 'day' | 'week' | 'month' | 'agenda'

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

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** 这个时刻在某个时区里的钟面，当成 UTC 的毫秒数（用来算差几小时、是哪一天） */
function wallClock(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(at))
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
}

/** 这个时刻在某个时区里是哪天：2026-12-08 */
export const dateInZone = (d: Date, timeZone: string) => new Date(wallClock(d.getTime(), timeZone)).toISOString().slice(0, 10)

/** 某个时区里那天的 0 点（全天事件的起止）。那天没有 0 点（夏令时正好跳过）就是那天最早的时刻，和服务器一样 */
export function midnightInZone(date: string, timeZone: string): Date | null {
  if (!parseDateParam(date)) return null
  const utc = Date.parse(`${date}T00:00:00Z`)
  const first = utc - (wallClock(utc, timeZone) - utc)
  const second = utc - (wallClock(first, timeZone) - first)
  const that = [first, second].filter((x) => dateInZone(new Date(x), timeZone) === date)
  return new Date(that.length > 0 ? Math.min(...that) : second)
}

/** 月视图一共 6 行 × 7 列 */
export const MONTH_CELLS = 42
/** 日程视图一次看多少天（和手机上一段的长度一样） */
export const AGENDA_VIEW_DAYS = 28

/** 这个月的 1 号 0 点 */
export const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)

/** 月视图和小月历要画的 42 天：从 1 号所在那周的周一开始 */
export function monthDays(date: Date): Date[] {
  const first = startOfWeek(startOfMonth(date))
  return Array.from({ length: MONTH_CELLS }, (_, i) => addDays(first, i))
}

/** 当前看的这一段：日视图一天，周视图周一到周日，月视图 42 天（含前后月份的几天），日程视图从这天起 28 天。to 不含 */
export function viewRange(view: CalendarView, date: Date): { from: Date; to: Date } {
  if (view === 'day') {
    const from = startOfDay(date)
    return { from, to: addDays(from, 1) }
  }
  if (view === 'month') {
    const from = startOfWeek(startOfMonth(date))
    return { from, to: addDays(from, MONTH_CELLS) }
  }
  if (view === 'agenda') {
    const from = startOfDay(date)
    return { from, to: addDays(from, AGENDA_VIEW_DAYS) }
  }
  const from = startOfWeek(date)
  return { from, to: addDays(from, 7) }
}

/** ‹ › 一次走多远：日视图一天，周视图一周，月视图一个月（日子超出时取月底），日程视图 28 天 */
export function stepDate(view: CalendarView, date: Date, direction: 1 | -1) {
  if (view === 'month') {
    const last = new Date(date.getFullYear(), date.getMonth() + direction + 1, 0).getDate()
    return new Date(date.getFullYear(), date.getMonth() + direction, Math.min(date.getDate(), last))
  }
  const days = view === 'day' ? 1 : view === 'week' ? 7 : AGENDA_VIEW_DAYS
  return addDays(date, direction * days)
}

/**
 * 顶部的标题，像谷歌日历按月写：日视图「2026年12月8日」，周和日程视图「2026年12月」，
 * 跨月「2026年11月 – 12月」，跨年「2026年12月 – 2027年1月」；月视图「2026年12月」
 */
export function rangeTitle(view: CalendarView, date: Date, lang: string) {
  const { from, to } = viewRange(view, date)
  const last = addDays(to, -1)
  const en = lang === 'en'
  const month = (x: Date, style: 'long' | 'short') => new Intl.DateTimeFormat('en', { month: style }).format(x)
  if (view === 'day') {
    return en
      ? new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric' }).format(from)
      : `${from.getFullYear()}年${from.getMonth() + 1}月${from.getDate()}日`
  }
  // 月视图只看 1 号所在的那个月，不管前后补的那几天
  const [a, b] = view === 'month' ? [startOfMonth(date), startOfMonth(date)] : [from, last]
  if (en) {
    if (a.getFullYear() !== b.getFullYear()) return `${month(a, 'short')} ${a.getFullYear()} – ${month(b, 'short')} ${b.getFullYear()}`
    if (a.getMonth() !== b.getMonth()) return `${month(a, 'short')} – ${month(b, 'short')} ${b.getFullYear()}`
    return `${month(a, 'long')} ${a.getFullYear()}`
  }
  if (a.getFullYear() !== b.getFullYear()) return `${a.getFullYear()}年${a.getMonth() + 1}月 – ${b.getFullYear()}年${b.getMonth() + 1}月`
  if (a.getMonth() !== b.getMonth()) return `${a.getFullYear()}年${a.getMonth() + 1}月 – ${b.getMonth() + 1}月`
  return `${a.getFullYear()}年${a.getMonth() + 1}月`
}

/** 手机列表里的月份小标题：2026年12月 / December 2026 */
export const monthHeading = (d: Date, lang: string) =>
  lang === 'en'
    ? new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(d)
    : `${d.getFullYear()}年${d.getMonth() + 1}月`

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

export const RECURRENCES: Recurrence[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly']
export const REMINDERS: (number | null)[] = [null, 0, 5, 15, 30, 60, 1440]
export const DEFAULT_REMINDER = 15

/** 重复规则的文字：每周写成「每周二」，每月写成「每月 8 日」，都按事件开始那天算 */
export function recurrenceLabel(recurrence: Recurrence, start: Date, t: TFunction) {
  if (recurrence === 'weekly') return t('calendar.rec.weeklyOn', { day: t(`calendar.weekdays.${start.getDay()}`) })
  if (recurrence === 'monthly') return t('calendar.rec.monthlyOn', { day: start.getDate() })
  if (recurrence === 'yearly') {
    const date = new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric' }).format(start)
    return t('calendar.rec.yearlyOn', { month: start.getMonth() + 1, day: start.getDate(), date })
  }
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

/** 拖选和拖动时，时间对齐到几分钟 */
export const DRAG_SNAP_MINUTES = 15

/** 把分钟数对齐到最近的 15 分钟 */
export const snapMinutes = (minutes: number, step = DRAG_SNAP_MINUTES) => Math.round(minutes / step) * step

/** 在一天的格子里纵向 y 像素对应当天的第几分钟（不对齐，0–1440） */
export const minutesAtPixel = (y: number) => Math.min(24 * 60, Math.max(0, (y / HOUR_PX) * 60))

/** 某天的第几分钟，换成一个时刻 */
export const atMinutes = (day: Date, minutes: number) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(minutes / 60), minutes % 60)

/** 能不能在格子里拖动：自己组织的、不重复的、不是全天的（重复事件只能在编辑里改整个系列） */
export const canDrag = (e: Pick<CalendarEvent, 'canEdit' | 'recurrence' | 'allDay'>) =>
  e.canEdit && e.recurrence === 'none' && !e.allDay

/** 12月9日 周三 / Wed, Dec 9 */
export function dayLabel(d: Date, t: TFunction, lang: string) {
  const weekday = t(`calendar.weekdays.${d.getDay()}`)
  if (lang === 'en') return `${weekday}, ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(d)}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${weekday}`
}

/** 快速新建里的一行时间：12月9日 周三 · 14:30 – 15:00，全天的是「… · 全天」 */
export function quickSummary(start: Date, end: Date, allDay: boolean, t: TFunction, lang: string) {
  const day = dayLabel(start, t, lang)
  if (allDay) return `${day} · ${t('calendar.allDay')}`
  return `${day} · ${formatTime(start, lang)} – ${formatTime(end, lang)}`
}

/** 拖动后提示里的时间：12月9日 周三 10:00 */
export const movedLabel = (start: Date, t: TFunction, lang: string) => `${dayLabel(start, t, lang)} ${formatTime(start, lang)}`

/** 一个事件已经结束了：格子和列表里淡一些 */
export const isPast = (e: Pick<CalendarEvent, 'end'>, now: number) => new Date(e.end).getTime() <= now

/** 一年里的第几周（ISO：周一开始，有 1 月 4 日的那周是第 1 周） */
export function isoWeek(date: Date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

/** 表单里的日期：今年的写「12月9日 周三」，别的年份带上年「2027年1月4日 周一」（英文 Mon, Jan 4, 2027） */
export function dateFieldLabel(d: Date, now: Date, t: TFunction, lang: string) {
  if (d.getFullYear() === now.getFullYear()) return dayLabel(d, t, lang)
  const weekday = t(`calendar.weekdays.${d.getDay()}`)
  if (lang === 'en') return `${weekday}, ${new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(d)}`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${weekday}`
}

/** 表单里选钟点：每 15 分钟一个 */
export const TIME_STEP = 15

/** 列表里的一个钟点：time 是 09:30 这样的值，label 是显示的字 */
export interface TimeOption {
  time: string
  label: string
}

/** 结束时间的一个选项：多带一个算好的结束时刻（可能是第二天） */
export interface EndOption extends TimeOption {
  end: Date
}

/** 09:30 是一天里的第几分钟；不是这个格式返回 -1 */
export function minutesOfTime(time: string) {
  const m = /^(\d{2}):(\d{2})$/.exec(time)
  return m ? Number(m[1]) * 60 + Number(m[2]) : -1
}

const timeText = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

/** 一天里所有能选的钟点：00:00、00:15 … 23:45，共 96 个（一律 24 小时制） */
export function timeOptions(): TimeOption[] {
  return Array.from({ length: (24 * 60) / TIME_STEP }, (_, i) => {
    const time = timeText(i * TIME_STEP)
    return { time, label: time }
  })
}

const AM_WORDS = ['上午', '早上', '早晨', '凌晨']
const PM_WORDS = ['中午', '下午', '晚上', '傍晚']

/**
 * 读手打的钟点，换成 09:30 这样的；看不懂返回 null。认这些写法：
 * 9、930、0930、9:30、9.30、21、3pm、3:30 pm、12am、下午3点、下午3点半、3点15分、15点
 */
export function parseTime(text: string): string | null {
  let s = text.trim().toLowerCase().replace(/\s+/g, '').replace(/：/g, ':')
  if (!s) return null
  let half: 'am' | 'pm' | null = null
  const word = [...AM_WORDS, ...PM_WORDS].find((w) => s.startsWith(w))
  if (word) {
    half = AM_WORDS.includes(word) ? 'am' : 'pm'
    s = s.slice(word.length)
  }
  const suffix = /(a\.?m\.?|p\.?m\.?|a|p)$/.exec(s)
  if (suffix && !half) {
    half = suffix[1].startsWith('a') ? 'am' : 'pm'
    s = s.slice(0, -suffix[1].length)
  }
  let hour: number
  let minute = 0
  const clock = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(s)
  const zh = /^(\d{1,2})[点时](?:(半)|(\d{1,2})分?)?$/.exec(s)
  const digits = /^(\d{3,4})$/.exec(s)
  if (clock) {
    hour = Number(clock[1])
    minute = clock[2] ? Number(clock[2]) : 0
  } else if (zh) {
    hour = Number(zh[1])
    minute = zh[2] ? 30 : zh[3] ? Number(zh[3]) : 0
  } else if (digits) {
    hour = Number(digits[1].slice(0, -2))
    minute = Number(digits[1].slice(-2))
  } else {
    return null
  }
  if (half) {
    // 「下午15点」这种本来就是 24 小时制的也认；「上午15点」「0pm」不认
    if (hour > 12 ? half === 'am' : hour === 0) return null
    if (hour <= 12) hour = (hour % 12) + (half === 'pm' ? 12 : 0)
  }
  if (hour > 23 || minute > 59) return null
  return timeText(hour * 60 + minute)
}

/** 一段时间多长：30 分钟、1 小时、1 小时 30 分钟（英文 30 min、1 hr、2 hrs、1 hr 30 min） */
export function formatDuration(minutes: number, t: TFunction) {
  if (minutes < 60) return t('calendar.duration.min', { count: minutes })
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m === 0 ? t('calendar.duration.hours', { count: h }) : t('calendar.duration.hoursMin', { h, m })
}

/**
 * 结束时间的选项（像谷歌日历）：从开始后 15 分钟到 24 小时，每 15 分钟一个，后面写多长：「15:00（30 分钟）」，
 * 过了半夜的写「00:30（次日 · 10 小时）」。都按真实的时刻往后加（跨夏令时也是真的过了这么久）。
 * current 是现在的结束时刻：不在格子上（比如 14:50）但在这 24 小时里，也插进去，免得列表里找不到它
 */
export function endOptions(start: Date, t: TFunction, current?: Date | null): EndOption[] {
  const option = (end: Date): EndOption => {
    const duration = formatDuration(Math.round((end.getTime() - start.getTime()) / 60_000), t)
    const time = timeInput(end)
    const label = sameDay(end, start) ? t('calendar.endChoice', { time, duration }) : t('calendar.endChoiceNextDay', { time, duration })
    return { time, label, end }
  }
  const list = Array.from({ length: (24 * 60) / TIME_STEP }, (_, i) => option(new Date(start.getTime() + (i + 1) * TIME_STEP * 60_000)))
  if (current) {
    const diff = current.getTime() - start.getTime()
    if (diff > 0 && diff <= 24 * 60 * 60_000 && !list.some((o) => o.end.getTime() === current.getTime())) {
      const at = list.findIndex((o) => o.end > current)
      list.splice(at < 0 ? list.length : at, 0, option(current))
    }
  }
  return list
}

/** 新建时默认的开始时间：今天是现在往后凑到下一个半点；别的日子是上班时间（日历设置里的，没有就是 9 点） */
export function defaultStart(day: Date, now: Date | number, workStart?: string | null): Date {
  const current = new Date(now)
  if (sameDay(day, current)) {
    const d = new Date(current)
    d.setSeconds(0, 0)
    d.setMinutes(d.getMinutes() < 30 ? 30 : 60)
    return d
  }
  const minutes = workStart ? minutesOfTime(workStart.slice(0, 5)) : -1
  return atMinutes(day, minutes >= 0 ? minutes : 9 * 60)
}
