import type { CSSProperties } from 'react'
import type { WorkItem } from '../api/work'

// 日期都是 yyyy-mm-dd 的字，按公司那边的日子算；「今天」只用服务器给的，不用这台设备的钟。
// 状态、超时、分组的规矩和 AIOS「我的工作」一样，那边改了这里要跟着改
const DAY = 86_400_000
export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10)
export const daysBetween = (later: string, earlier: string) => Math.round((Date.parse(later) - Date.parse(earlier)) / DAY)
/** 0 是星期天，一个星期从星期天开始、星期六结束 */
export const weekday = (date: string) => new Date(Date.parse(date)).getUTCDay()
export const weekEnd = (today: string) => addDays(today, 6 - weekday(today))

export const doing = (w: WorkItem) => w.state === 'doing'
export const isLate = (w: WorkItem, today: string) => doing(w) && w.due < today
/** 问了能不能延期，还没回 */
export const asking = (w: WorkItem) => doing(w) && w.ask !== null && !w.ask.refusal
/** 要写为什么超时：过了期限，又还没说过 */
export const owesReason = (w: WorkItem, today: string) => isLate(w, today) && !w.lateKnown
/** 今天要做的：到期了，或者自己排在今天（以前排的没做完也算） */
export const forToday = (w: WorkItem, today: string) => w.due <= today || (w.plan !== null && w.plan <= today)
/** 在日历和分组里算哪一天 */
export function placeOf(w: WorkItem, today: string) {
  if (!doing(w)) return w.finished ?? w.due
  return forToday(w, today) ? today : (w.plan ?? w.due)
}

export type Tone = 'go' | 'wait' | 'bad' | 'ok' | 'slow'
export type StatusCode =
  | 'listed' | 'department' | 'doing' | 'waiting' | 'doneOnTime' | 'doneLate' | 'asking' | 'refused' | 'returned' | 'extended'

/** 每种状态的颜色：go 在做，wait 在等 Head，bad 要再处理，ok 准时完成，slow 超时完成 */
export const TONES: Record<StatusCode, Tone> = {
  listed: 'go', department: 'wait', doing: 'go', waiting: 'wait', doneOnTime: 'ok', doneLate: 'slow',
  asking: 'wait', refused: 'bad', returned: 'bad', extended: 'go',
}

export function statusOf(w: WorkItem): StatusCode {
  if (w.state === 'done') return w.wasLate || (w.finished ?? w.due) > w.due ? 'doneLate' : 'doneOnTime'
  if (w.state !== 'doing') return w.state
  if (w.ask) return w.ask.refusal ? 'refused' : 'asking'
  if (w.returnReason) return 'returned'
  return w.wasLate ? 'extended' : 'doing'
}

export interface Level {
  id: string
  name: string
  color: string
}

export const BUILT_IN = [
  { id: 'urgent', color: '#f04858' },
  { id: 'important', color: '#ff8a1f' },
  { id: 'normal', color: '#5b94f7' },
] as const

/** 优先级的格子：三种固定的各有调好的底色和字色；自己加的按选的颜色现配，太鲜的也会压柔（styles/workColors.css） */
export function tint(color: string): CSSProperties {
  const known = BUILT_IN.find((l) => l.color === color)
  return (known
    ? { '--tint': `var(--wk-${known.id})`, '--ink': `var(--wk-${known.id}-ink)` }
    : {
        '--tint': `color-mix(in srgb, ${color} var(--wk-own-fill), var(--wk-own-base))`,
        '--ink': `color-mix(in srgb, ${color} 72%, var(--wk-own-ink))`,
      }) as CSSProperties
}

export interface Slot {
  key: 'late' | 'today' | 'week' | 'next' | 'later' | 'sent'
  color: string
  /** 在这一组最下面直接加的，几时要。空的就不能在这里加 */
  add: string
  items: WorkItem[]
}

type Order = (a: WorkItem, b: WorkItem) => number

/** 我的工作分成几组：超时、今天、这星期、下星期、更以后、交了的。没有工作的组不出现，能直接加的三组一直在 */
export function slotsOf(items: WorkItem[], today: string, order: Order, searching: boolean): Slot[] {
  const end = weekEnd(today)
  const nextEnd = addDays(end, 7)
  const live = items.filter(doing).sort(order)
  const rest = live.filter((w) => !isLate(w, today))
  const between = (from: string, to: string) => rest.filter((w) => placeOf(w, today) > from && placeOf(w, today) <= to)
  const slots: Slot[] = [
    { key: 'late', color: '#e0526a', add: '', items: live.filter((w) => isLate(w, today)) },
    { key: 'today', color: '#2fae7f', add: today, items: rest.filter((w) => placeOf(w, today) === today) },
    { key: 'week', color: '#5b94f7', add: end > today ? end : '', items: between(today, end) },
    { key: 'next', color: '#8d7bf0', add: addDays(end, 6), items: between(end, nextEnd) },
    { key: 'later', color: '#7f8db0', add: '', items: rest.filter((w) => placeOf(w, today) > nextEnd) },
    {
      key: 'sent', color: '#5d9c86', add: '',
      items: items.filter((w) => !doing(w)).sort((a, b) => (b.finished ?? b.due).localeCompare(a.finished ?? a.due)),
    },
  ]
  return slots.filter((s) => s.items.length > 0 || (s.add !== '' && !searching))
}

export const CALENDAR_DAYS = 35
/** 日历从这星期的星期天开始看五个星期；page 往前、往后一次四个星期 */
export const calendarStart = (today: string, page: number) => addDays(today, page * 28 - weekday(today))
export const calendarEnd = (start: string) => addDays(start, CALENDAR_DAYS - 1)
