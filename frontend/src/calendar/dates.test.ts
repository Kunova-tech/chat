import { beforeEach, describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../api/calendar'
import i18n from '../i18n'
import {
  addDays,
  canJoin,
  canJoinBeforeEnd,
  dateParam,
  dayHeading,
  eventsOnDay,
  eventTone,
  fromInputs,
  HOUR_PX,
  layoutOverlaps,
  minutesAtOffset,
  parseDateParam,
  recurrenceLabel,
  reminderLabel,
  startOfWeek,
  stepDate,
  viewRange,
} from './dates'

// 2026-12-07 是周一，12-08 周二，12-13 周日，12-14 又是周一
const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute)

const event = (patch: Partial<CalendarEvent> = {}): CalendarEvent => ({
  eventId: 'e1',
  start: at(8, 10).toISOString(),
  end: at(8, 11).toISOString(),
  allDay: false,
  title: '周会',
  notes: '',
  timeZone: 'Asia/Shanghai',
  recurrence: 'none',
  reminderMinutes: 15,
  online: false,
  conversation: null,
  organizer: { id: 'u1', displayName: 'Ana' },
  attendees: [],
  myResponse: 'organizer',
  canEdit: true,
  ...patch,
})

beforeEach(async () => {
  await i18n.changeLanguage('zh')
})

describe('calendar dates', () => {
  it('weeks start on Monday', () => {
    expect(dateParam(startOfWeek(at(8)))).toBe('2026-12-07')
    expect(dateParam(startOfWeek(at(7)))).toBe('2026-12-07')
    // 周日属于前一周的末尾，不是下一周的开头
    expect(dateParam(startOfWeek(at(13, 23, 30)))).toBe('2026-12-07')
    expect(dateParam(startOfWeek(at(14)))).toBe('2026-12-14')
  })

  it('ranges are one day or seven days, end exclusive', () => {
    const day = viewRange('day', at(8, 15))
    expect(day.from).toEqual(at(8))
    expect(day.to).toEqual(at(9))
    const week = viewRange('week', at(8, 15))
    expect(week.from).toEqual(at(7))
    expect(week.to).toEqual(at(14))
    expect(stepDate('week', at(8), 1)).toEqual(at(15))
    expect(stepDate('day', at(8), -1)).toEqual(at(7))
  })

  it('addDays crosses month ends and keeps the clock time', () => {
    expect(dateParam(addDays(new Date(2026, 11, 31, 9, 30), 1))).toBe('2027-01-01')
    expect(addDays(new Date(2026, 11, 31, 9, 30), 1).getHours()).toBe(9)
  })

  it('parses and builds the date in the address', () => {
    expect(dateParam(at(8))).toBe('2026-12-08')
    expect(parseDateParam('2026-12-08')).toEqual(at(8))
    expect(parseDateParam('2026-02-30')).toBeNull()
    expect(parseDateParam('tomorrow')).toBeNull()
    expect(parseDateParam(null)).toBeNull()
    expect(fromInputs('2026-12-08', '09:30')).toEqual(at(8, 9, 30))
    expect(fromInputs('2026-12-08', '25:00')).toBeNull()
  })

  it('snaps a click to 30-minute steps', () => {
    expect(minutesAtOffset(0)).toBe(0)
    expect(minutesAtOffset(HOUR_PX * 9 + 5)).toBe(9 * 60)
    expect(minutesAtOffset(HOUR_PX * 9 + HOUR_PX * 0.6)).toBe(9 * 60 + 30)
    expect(minutesAtOffset(HOUR_PX * 24 + 100)).toBe(23 * 60 + 30)
  })

  it('puts overlapping events side by side and leaves the rest full width', () => {
    const placed = layoutOverlaps([
      { id: 'a', startMin: 9 * 60, endMin: 11 * 60 },
      { id: 'b', startMin: 10 * 60, endMin: 12 * 60 },
      { id: 'c', startMin: 10 * 60 + 30, endMin: 11 * 60 },
      { id: 'd', startMin: 13 * 60, endMin: 14 * 60 },
    ])
    const by = Object.fromEntries(placed.map((p) => [p.item.id, p]))
    expect(by.a).toMatchObject({ col: 0, cols: 3 })
    expect(by.b).toMatchObject({ col: 1, cols: 3 })
    expect(by.c).toMatchObject({ col: 2, cols: 3 })
    expect(by.d).toMatchObject({ col: 0, cols: 1 })
    // 一个接着一个（前一个结束时后一个开始）不算重叠
    const chain = layoutOverlaps([
      { startMin: 540, endMin: 600 },
      { startMin: 600, endMin: 660 },
    ])
    expect(chain.map((p) => [p.col, p.cols])).toEqual([[0, 1], [0, 1]])
  })

  it('cuts events that cross midnight into each day, and keeps all-day events apart', () => {
    const night = event({ start: at(8, 22).toISOString(), end: at(9, 2).toISOString() })
    const allDay = event({ eventId: 'e2', allDay: true, start: at(8).toISOString(), end: at(10).toISOString() })
    const monday = eventsOnDay(at(8), [night, allDay])
    expect(monday.allDay).toEqual([allDay])
    expect(monday.timed.map((s) => [s.startMin, s.endMin])).toEqual([[22 * 60, 24 * 60]])
    const tuesday = eventsOnDay(at(9), [night, allDay])
    expect(tuesday.allDay).toEqual([allDay])
    expect(tuesday.timed.map((s) => [s.startMin, s.endMin])).toEqual([[0, 120]])
    // 全天事件的结束是最后一天的下一天 0 点，那天不算
    expect(eventsOnDay(at(10), [allDay]).allDay).toEqual([])
  })

  it('labels recurrence with the weekday and the day of the month', () => {
    const tuesday = at(8, 10)
    const t = i18n.t.bind(i18n)
    expect(recurrenceLabel('none', tuesday, t)).toBe('不重复')
    expect(recurrenceLabel('daily', tuesday, t)).toBe('每天')
    expect(recurrenceLabel('weekdays', tuesday, t)).toBe('每个工作日')
    expect(recurrenceLabel('weekly', tuesday, t)).toBe('每周二')
    expect(recurrenceLabel('weekly', at(13), t)).toBe('每周日')
    expect(recurrenceLabel('monthly', tuesday, t)).toBe('每月 8 日')
    expect(reminderLabel(null, t)).toBe('不提醒')
    expect(reminderLabel(0, t)).toBe('准时')
    expect(reminderLabel(1440, t)).toBe('1 天前')
  })

  it('shows the join button from 5 minutes before the start until the end', () => {
    const meeting = event({ online: true, conversation: { id: 'c1', kind: 'dm', title: null, teamId: null } })
    const start = at(8, 10).getTime()
    expect(canJoin(meeting, start - 6 * 60_000)).toBe(false)
    expect(canJoin(meeting, start - 5 * 60_000)).toBe(true)
    expect(canJoin(meeting, start + 30 * 60_000)).toBe(true)
    expect(canJoin(meeting, at(8, 11).getTime())).toBe(false)
    expect(canJoin({ ...meeting, online: false }, start)).toBe(false)
    expect(canJoin({ ...meeting, conversation: null }, start)).toBe(false)
  })

  it('lets the details join any online meeting that has not ended', () => {
    const meeting = event({ online: true, conversation: { id: 'c1', kind: 'dm', title: null, teamId: null } })
    const start = at(8, 10).getTime()
    expect(canJoinBeforeEnd(meeting, start - 3 * 86_400_000)).toBe(true)
    expect(canJoinBeforeEnd(meeting, start + 30 * 60_000)).toBe(true)
    expect(canJoinBeforeEnd(meeting, at(8, 11).getTime())).toBe(false)
    expect(canJoinBeforeEnd({ ...meeting, online: false }, start)).toBe(false)
    expect(canJoinBeforeEnd({ ...meeting, conversation: null }, start)).toBe(false)
  })

  it('tells personal, pending, accepted and declined events apart', () => {
    expect(eventTone(event())).toBe('personal')
    const invite = { attendees: [{ userId: 'u2', displayName: '王芳', response: 'pending' as const }] }
    expect(eventTone(event(invite))).toBe('solid')
    expect(eventTone(event({ ...invite, myResponse: 'pending', canEdit: false }))).toBe('pending')
    expect(eventTone(event({ ...invite, myResponse: 'accepted', canEdit: false }))).toBe('solid')
    expect(eventTone(event({ ...invite, myResponse: 'declined', canEdit: false }))).toBe('declined')
  })

  it('names the days in the phone list', () => {
    const t = i18n.t.bind(i18n)
    const now = at(8, 9)
    expect(dayHeading(at(8), now, t, 'zh')).toBe('今天')
    expect(dayHeading(at(9), now, t, 'zh')).toBe('明天')
    expect(dayHeading(at(11), now, t, 'zh')).toBe('12月11日 周五')
  })
})
