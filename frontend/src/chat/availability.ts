import type { TFunction } from 'i18next'
import type { Availability } from '../api/calendar'

// 资料卡上「空闲 / 忙碌」「工作时间」「当地时间」的文字（像 Teams 的资料卡）

export const timeIn = (date: Date, lang: string, zone?: string) =>
  new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(date)

const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** 到什么时候：今天之内写几点，不是今天写日期（外出常常好几天） */
const untilLabel = (until: Date, lang: string, now: Date) =>
  sameLocalDay(until, now)
    ? timeIn(until, lang)
    : new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { month: 'short', day: 'numeric', weekday: 'short' }).format(until)

/**
 * 空闲还是忙：外出「外出 · 到 12月30日」、专注时间「专注中 · 到 15:00」，正在开会「忙碌 · 16:00 结束」，
 * 今天后面还有会「空闲到 15:00」，今天没会了「今天都空闲」。时间按看的人自己的时区显示。now 只给测试用
 */
export function freeBusyLabel(
  a: Pick<Availability, 'busyUntil' | 'nextBusyAt'> & Partial<Pick<Availability, 'outOfOfficeUntil' | 'focusUntil'>>,
  lang: string,
  t: TFunction,
  now = new Date(),
) {
  // 全天的外出到的是第二天 0 点：往前退一点，显示成最后那一天
  if (a.outOfOfficeUntil) return t('chat.outOfOfficeUntil', { time: untilLabel(new Date(new Date(a.outOfOfficeUntil).getTime() - 1), lang, now) })
  if (a.focusUntil) return t('chat.focusUntil', { time: untilLabel(new Date(a.focusUntil), lang, now) })
  if (a.busyUntil) return t('chat.busyUntil', { time: timeIn(new Date(a.busyUntil), lang) })
  if (a.nextBusyAt && sameLocalDay(new Date(a.nextBusyAt), now)) {
    return t('chat.freeUntil', { time: timeIn(new Date(a.nextBusyAt), lang) })
  }
  return t('chat.freeAllDay')
}

const dayName = (day: number, lang: string) =>
  new Intl.DateTimeFormat(lang === 'en' ? 'en' : 'zh-CN', { weekday: 'short' }).format(new Date(2024, 0, day)) // 2024-01-01 是周一

/** 今天的工作地点：「今天在家办公」「今天在 xx 办公」；没写为 null */
export function workingLocationLabel(a: Partial<Pick<Availability, 'locationKind' | 'locationName'>>, t: TFunction) {
  if (!a.locationKind) return null
  return t(`chat.workingFrom.${a.locationKind}`, { name: a.locationName ?? '' })
}

/** 工作日：连着的写成「周一至周五」，不连着的一个个列出来「周一、周三、周五」，没有工作日是空字符串 */
export function workDaysLabel(days: number[], lang: string, t: TFunction) {
  const sorted = [...days].sort((a, b) => a - b)
  if (sorted.length === 0) return ''
  if (sorted.length === 7) return t('chat.everyDay')
  const contiguous = sorted.every((d, i) => i === 0 || d === sorted[i - 1] + 1)
  if (contiguous && sorted.length > 2) {
    return t('chat.dayRange', { from: dayName(sorted[0], lang), to: dayName(sorted.at(-1)!, lang) })
  }
  return sorted.map((d) => dayName(d, lang)).join(lang === 'en' ? ', ' : '、')
}

/** 「工作时间：周一至周五 09:00–18:00」，时刻是他自己时区的 */
export function workHoursLabel(a: Pick<Availability, 'workDays' | 'workStart' | 'workEnd'>, lang: string, t: TFunction) {
  const days = workDaysLabel(a.workDays, lang, t)
  if (!days) return null
  return t('chat.workHours', { days, from: a.workStart, to: a.workEnd })
}

/** 某个时区在 date 这一刻比 UTC 快多少分钟（东八区是 480） */
export function zoneOffsetMinutes(zone: string, date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
  return Math.round((asUtc - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000)
}

/**
 * 他那边现在几点、和我差几个小时：「当地时间 00:44 · 比你快 16 小时」。
 * 不知道他的时区、或者和我一样，返回 null（不显示这一行）。myZone、now 只给测试用
 */
export function localTimeLabel(zone: string | null, lang: string, t: TFunction, now = new Date(), myZone?: string) {
  if (!zone) return null
  let theirs: number
  try {
    theirs = zoneOffsetMinutes(zone, now)
  } catch {
    return null // 浏览器不认识的时区名
  }
  const mine = myZone ? zoneOffsetMinutes(myZone, now) : -now.getTimezoneOffset()
  const diff = theirs - mine
  if (diff === 0) return null
  const hours = Math.abs(diff) / 60
  const count = Number.isInteger(hours) ? hours : Number(hours.toFixed(1))
  const time = timeIn(now, lang, zone)
  return diff > 0 ? t('chat.localTimeAhead', { time, count }) : t('chat.localTimeBehind', { time, count })
}
