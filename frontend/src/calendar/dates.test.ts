import { beforeEach, describe, expect, it } from 'vitest'
import type { CalendarEvent } from '../api/calendar'
import i18n from '../i18n'
import {
  addDays,
  atMinutes,
  canDrag,
  canJoin,
  canJoinBeforeEnd,
  dateFieldLabel,
  dateParam,
  dayHeading,
  defaultStart,
  endOptions,
  eventsOnDay,
  eventTone,
  formatDuration,
  fromInputs,
  HOUR_PX,
  layoutOverlaps,
  minutesAtOffset,
  minutesAtPixel,
  monthDays,
  monthHeading,
  parseDateParam,
  parseTime,
  quickSummary,
  rangeTitle,
  recurrenceLabel,
  reminderLabel,
  snapMinutes,
  startOfMonth,
  startOfWeek,
  stepDate,
  TIME_STEP,
  timeOptions,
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
  kind: 'event',
  done: false,
  autoDecline: false,
  declineMessage: '',
  muteNotifications: false,
  locationKind: null,
  locationName: '',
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

  it('ranges for the month view are 42 days from the Monday of the week with the 1st', () => {
    // 2026-12-01 是周二：从 11-30（周一）起 42 天，到 2027-01-11（不含）
    const month = viewRange('month', at(8))
    expect(month.from).toEqual(new Date(2026, 10, 30))
    expect(month.to).toEqual(new Date(2027, 0, 11))
    // 1 号正好是周一（2026-06-01）：就从 1 号起
    expect(viewRange('month', new Date(2026, 5, 15)).from).toEqual(new Date(2026, 5, 1))
    // 一次拉 42 天，不超过服务器的 62 天
    expect((month.to.getTime() - month.from.getTime()) / 86_400_000).toBeLessThanOrEqual(62)
    const days = monthDays(at(8))
    expect(days).toHaveLength(42)
    expect(days[0]).toEqual(new Date(2026, 10, 30))
    expect(days[41]).toEqual(new Date(2027, 0, 10))
    expect(startOfMonth(at(20))).toEqual(at(1))
  })

  it('the schedule view is 28 days from the date, and each view steps by its own size', () => {
    expect(viewRange('agenda', at(8, 15))).toEqual({ from: at(8), to: at(36) })
    expect(stepDate('agenda', at(8), 1)).toEqual(at(36))
    // 月视图走一个月，日子超出的取月底
    expect(stepDate('month', at(8), 1)).toEqual(new Date(2027, 0, 8))
    expect(stepDate('month', new Date(2026, 0, 31), 1)).toEqual(new Date(2026, 1, 28))
    expect(stepDate('month', new Date(2026, 0, 15), -1)).toEqual(new Date(2025, 11, 15))
  })

  it('titles the range by month, like Google Calendar', () => {
    expect(rangeTitle('day', at(8), 'zh')).toBe('2026年12月8日')
    expect(rangeTitle('week', at(8), 'zh')).toBe('2026年12月')
    expect(rangeTitle('month', at(8), 'zh')).toBe('2026年12月')
    // 周跨月、跨年
    expect(rangeTitle('week', new Date(2026, 10, 30), 'zh')).toBe('2026年11月 – 12月')
    expect(rangeTitle('week', new Date(2026, 11, 29), 'zh')).toBe('2026年12月 – 2027年1月')
    // 月视图只看 1 号所在的月，不管补的那几天
    expect(rangeTitle('month', new Date(2026, 10, 30), 'zh')).toBe('2026年11月')
    // 日程 28 天：12-08 到 01-04
    expect(rangeTitle('agenda', at(8), 'zh')).toBe('2026年12月 – 2027年1月')
    expect(rangeTitle('day', at(8), 'en')).toBe('December 8, 2026')
    expect(rangeTitle('week', at(8), 'en')).toBe('December 2026')
    expect(rangeTitle('week', new Date(2026, 10, 30), 'en')).toBe('Nov – Dec 2026')
    expect(rangeTitle('week', new Date(2026, 11, 29), 'en')).toBe('Dec 2026 – Jan 2027')
    expect(monthHeading(at(8), 'zh')).toBe('2026年12月')
    expect(monthHeading(at(8), 'en')).toBe('December 2026')
  })

  it('snaps dragged minutes to 15 and turns pixels into minutes', () => {
    expect(snapMinutes(0)).toBe(0)
    expect(snapMinutes(7)).toBe(0)
    expect(snapMinutes(8)).toBe(15)
    expect(snapMinutes(603.75)).toBe(600)
    expect(snapMinutes(685)).toBe(690)
    expect(snapMinutes(-20)).toBe(-15)
    expect(snapMinutes(50, 30)).toBe(60)
    expect(minutesAtPixel(HOUR_PX * 10 + HOUR_PX / 2)).toBe(630)
    expect(minutesAtPixel(-5)).toBe(0)
    expect(minutesAtPixel(HOUR_PX * 30)).toBe(24 * 60)
    expect(atMinutes(at(9), 14 * 60 + 45)).toEqual(at(9, 14, 45))
  })

  it('writes the quick-create summary with the day, the times or all day', () => {
    const t = i18n.t.bind(i18n)
    expect(quickSummary(at(9, 14, 30), at(9, 15), false, t, 'zh')).toBe('12月9日 周三 · 14:30 – 15:00')
    expect(quickSummary(at(9), at(10), true, t, 'zh')).toBe('12月9日 周三 · 全天')
    expect(quickSummary(at(9, 14, 30), at(9, 15), false, i18n.getFixedT('en'), 'en')).toBe('Wed, Dec 9 · 14:30 – 15:00')
  })

  it('only own one-off timed events can be dragged', () => {
    expect(canDrag(event())).toBe(true)
    expect(canDrag(event({ recurrence: 'weekly' }))).toBe(false)
    expect(canDrag(event({ allDay: true }))).toBe(false)
    expect(canDrag(event({ canEdit: false }))).toBe(false)
  })
})

describe('time fields', () => {
  const zh = () => i18n.getFixedT('zh')
  const en = () => i18n.getFixedT('en')

  it('reads typed times in the usual ways, 24-hour out', () => {
    const cases: [string, string][] = [
      ['9', '09:00'],
      ['930', '09:30'],
      ['0930', '09:30'],
      ['9:30', '09:30'],
      ['9.30', '09:30'],
      ['21', '21:00'],
      ['2130', '21:30'],
      ['3pm', '15:00'],
      ['3:30 pm', '15:30'],
      ['3:30PM', '15:30'],
      ['3a', '03:00'],
      ['12am', '00:00'],
      ['12pm', '12:00'],
      ['下午3点', '15:00'],
      ['下午3点半', '15:30'],
      ['上午10点15分', '10:15'],
      ['晚上8点', '20:00'],
      ['15点', '15:00'],
      ['  14：30 ', '14:30'],
      ['00:00', '00:00'],
      ['23:59', '23:59'],
    ]
    for (const [text, time] of cases) expect([text, parseTime(text)]).toEqual([text, time])
  })

  it('gives null for what is not a time', () => {
    for (const text of ['', '   ', 'abc', '24:00', '25', '9:60', '1260', '0am', '上午15点', '9:5', '12345']) {
      expect([text, parseTime(text)]).toEqual([text, null])
    }
  })

  it('has 96 times a day, every 15 minutes, 24-hour', () => {
    const options = timeOptions()
    expect(options).toHaveLength(96)
    expect(TIME_STEP).toBe(15)
    expect(options[0]).toEqual({ time: '00:00', label: '00:00' })
    expect(options[1].time).toBe('00:15')
    expect(options[54].time).toBe('13:30')
    expect(options.at(-1)?.time).toBe('23:45')
  })

  it('writes how long something lasts', () => {
    expect(formatDuration(15, zh())).toBe('15 分钟')
    expect(formatDuration(60, zh())).toBe('1 小时')
    expect(formatDuration(90, zh())).toBe('1 小时 30 分钟')
    expect(formatDuration(600, zh())).toBe('10 小时')
    expect(formatDuration(45, en())).toBe('45 min')
    expect(formatDuration(60, en())).toBe('1 hr')
    expect(formatDuration(120, en())).toBe('2 hrs')
    expect(formatDuration(150, en())).toBe('2 hr 30 min')
  })

  it('lists end times from 15 minutes to a day after the start, with the length and 次日', () => {
    const list = endOptions(at(8, 14, 30), zh())
    expect(list).toHaveLength(96)
    expect(list[0]).toMatchObject({ time: '14:45', label: '14:45（15 分钟）', end: at(8, 14, 45) })
    expect(list[1].label).toBe('15:00（30 分钟）')
    expect(list[5].label).toBe('16:00（1 小时 30 分钟）')
    expect(list.find((o) => o.time === '00:30')).toMatchObject({ label: '00:30（次日 · 10 小时）', end: at(9, 0, 30) })
    expect(list.at(-1)).toMatchObject({ time: '14:30', label: '14:30（次日 · 24 小时）', end: at(9, 14, 30) })
    expect(endOptions(at(8, 14, 30), en())[1].label).toBe('15:00 (30 min)')
    expect(endOptions(at(8, 23), en())[3].label).toBe('00:00 (next day · 1 hr)')
  })

  it('keeps an end that is off the 15-minute grid in the list', () => {
    const list = endOptions(at(8, 14), zh(), at(8, 14, 50))
    expect(list).toHaveLength(97)
    expect(list[3]).toMatchObject({ time: '14:50', label: '14:50（50 分钟）' })
    expect(list[4].time).toBe('15:00')
    // 不在这 24 小时里的不插
    expect(endOptions(at(8, 14), zh(), at(10, 14, 50))).toHaveLength(96)
  })

  it('starts new events at the next half hour today, else at the start of work', () => {
    expect(defaultStart(at(8), at(8, 10, 5))).toEqual(at(8, 10, 30))
    expect(defaultStart(at(8), at(8, 10, 30))).toEqual(at(8, 11))
    expect(defaultStart(at(8), at(8, 23, 40))).toEqual(at(9, 0))
    expect(defaultStart(at(15), at(8, 10, 5))).toEqual(at(15, 9))
    expect(defaultStart(at(15), at(8, 10, 5).getTime(), '08:30')).toEqual(at(15, 8, 30))
    expect(defaultStart(at(15), at(8, 10, 5), '08:30:00')).toEqual(at(15, 8, 30))
    expect(defaultStart(at(15), at(8, 10, 5), 'x')).toEqual(at(15, 9))
  })

  it('writes the date in the form with the weekday, and the year when it is not this year', () => {
    expect(dateFieldLabel(at(9), at(8), zh(), 'zh')).toBe('12月9日 周三')
    expect(dateFieldLabel(new Date(2027, 0, 4), at(8), zh(), 'zh')).toBe('2027年1月4日 周一')
    expect(dateFieldLabel(at(9), at(8), en(), 'en')).toBe('Wed, Dec 9')
    expect(dateFieldLabel(new Date(2027, 0, 4), at(8), en(), 'en')).toBe('Mon, Jan 4, 2027')
  })
})
