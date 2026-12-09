import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { freeBusyLabel, localTimeLabel, workDaysLabel, workHoursLabel, workingLocationLabel, zoneOffsetMinutes } from './availability'

describe('availability labels', () => {
  beforeEach(() => i18n.changeLanguage('zh'))
  const t = i18n.t
  const now = new Date(2026, 11, 8, 10, 0) // 本地时间上午 10 点
  const at = (h: number, m = 0, day = 8) => new Date(2026, 11, day, h, m).toISOString()

  it('free / busy', () => {
    expect(freeBusyLabel({ busyUntil: at(11, 30), nextBusyAt: null }, 'zh', t, now)).toBe('忙碌 · 11:30 结束')
    expect(freeBusyLabel({ busyUntil: null, nextBusyAt: at(15) }, 'zh', t, now)).toBe('空闲到 15:00')
    expect(freeBusyLabel({ busyUntil: null, nextBusyAt: at(9, 0, 9) }, 'zh', t, now)).toBe('今天都空闲')
    expect(freeBusyLabel({ busyUntil: null, nextBusyAt: null }, 'zh', t, now)).toBe('今天都空闲')
  })

  it('out of office and focus time come before busy / free', () => {
    const base = { busyUntil: at(18), nextBusyAt: null }
    // 全天的外出到 31 日 0 点：显示最后那一天 30 日
    expect(freeBusyLabel({ ...base, outOfOfficeUntil: at(0, 0, 31), focusUntil: null }, 'zh', t, now)).toMatch(/^外出 · 到 12月30日/)
    expect(freeBusyLabel({ ...base, outOfOfficeUntil: null, focusUntil: at(15) }, 'zh', t, now)).toBe('专注中 · 到 15:00')
    expect(freeBusyLabel({ ...base, outOfOfficeUntil: null, focusUntil: null }, 'zh', t, now)).toBe('忙碌 · 18:00 结束')
  })

  it('working location', () => {
    expect(workingLocationLabel({ locationKind: 'home', locationName: '' }, t)).toBe('今天在家办公')
    expect(workingLocationLabel({ locationKind: 'office', locationName: '' }, t)).toBe('今天在办公室')
    expect(workingLocationLabel({ locationKind: 'other', locationName: '深圳分部' }, t)).toBe('今天在 深圳分部 办公')
    expect(workingLocationLabel({ locationKind: null, locationName: null }, t)).toBeNull()
  })

  it('work days and hours', () => {
    expect(workDaysLabel([1, 2, 3, 4, 5], 'zh', t)).toBe('周一至周五')
    expect(workDaysLabel([1, 3, 5], 'zh', t)).toBe('周一、周三、周五')
    expect(workDaysLabel([1, 2, 3, 4, 5, 6, 7], 'zh', t)).toBe('每天')
    expect(workDaysLabel([], 'zh', t)).toBe('')
    expect(workHoursLabel({ workDays: [1, 2, 3, 4, 5], workStart: '09:00', workEnd: '18:00' }, 'zh', t)).toBe(
      '工作时间：周一至周五 09:00–18:00',
    )
    expect(workHoursLabel({ workDays: [], workStart: '09:00', workEnd: '18:00' }, 'zh', t)).toBeNull()
  })

  it('local time and difference', () => {
    const instant = new Date('2026-12-08T08:00:00Z')
    expect(zoneOffsetMinutes('Asia/Kuala_Lumpur', instant)).toBe(480)
    expect(zoneOffsetMinutes('America/Los_Angeles', instant)).toBe(-480)
    expect(zoneOffsetMinutes('Asia/Kolkata', instant)).toBe(330)
    expect(localTimeLabel('Asia/Kuala_Lumpur', 'zh', t, instant, 'America/Los_Angeles')).toBe('当地时间 16:00 · 比你快 16 小时')
    expect(localTimeLabel('America/Los_Angeles', 'zh', t, instant, 'Asia/Kuala_Lumpur')).toBe('当地时间 00:00 · 比你慢 16 小时')
    expect(localTimeLabel('Asia/Kolkata', 'zh', t, instant, 'Asia/Kuala_Lumpur')).toBe('当地时间 13:30 · 比你慢 2.5 小时')
    expect(localTimeLabel('Asia/Shanghai', 'zh', t, instant, 'Asia/Kuala_Lumpur')).toBeNull()
    expect(localTimeLabel(null, 'zh', t, instant)).toBeNull()
    expect(localTimeLabel('Mars/Olympus', 'zh', t, instant)).toBeNull()
  })

  it('english', async () => {
    await i18n.changeLanguage('en')
    const instant = new Date('2026-12-08T08:00:00Z')
    expect(localTimeLabel('Asia/Tokyo', 'en', t, instant, 'Asia/Kuala_Lumpur')).toBe('17:00 local time · 1 hour ahead of you')
    expect(workDaysLabel([1, 2, 3, 4, 5], 'en', t)).toBe('Mon–Fri')
  })
})
